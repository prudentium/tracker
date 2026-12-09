import { useMemo, useState, type FormEvent } from 'react'
import { Check } from 'lucide-react'
import { isEvmAddress } from '../lib/base'
import { looksLikeSecret, parseBtcSource, previewFirstAddress } from '../lib/btc'
import { fmtBrl, fmtQty, parseNumber } from '../lib/format'
import { weightedAvgPrice } from '../lib/pl'
import { KIND_INFO, findDuplicateSource, unitPrice } from '../lib/portfolio'
import type { Asset, AssetKind, Prices, ScriptType } from '../lib/types'
import AssetIcon from './AssetIcon'
import Modal from './Modal'

interface Props {
  initial?: Asset
  assets: Asset[]
  /** Preços já em cache, só para pré-preencher; nenhuma consulta nova. */
  prices?: Prices
  onSave: (a: Asset) => void
  onDelete: (id: string) => void
  onClose: () => void
}

const KINDS = Object.keys(KIND_INFO) as AssetKind[]

const SCRIPTS: { value: ScriptType; label: string }[] = [
  { value: 'auto', label: 'Automático (pelo prefixo)' },
  { value: 'wpkh', label: 'Native SegWit (bc1q…)' },
  { value: 'sh-wpkh', label: 'Nested SegWit (3…)' },
  { value: 'pkh', label: 'Legacy (1…)' },
  { value: 'tr', label: 'Taproot (bc1p…)' },
]

/** O que foi o aumento da quantidade manual. O app não adivinha. */
type Increase = 'compra' | 'transferencia' | 'manter'

/** Número para campo editável: centavos no grande, casas no pequeno. */
const inputNumber = (v: number) => String(Number(v.toFixed(v >= 1 ? 2 : 6))).replace('.', ',')

export default function AssetForm({ initial, assets, prices, onSave, onDelete, onClose }: Props) {
  const [kind, setKind] = useState<AssetKind>(initial?.kind ?? 'btc-onchain')
  const [label, setLabel] = useState(initial?.label ?? '')
  const [source, setSource] = useState(initial?.source ?? '')
  const [scriptType, setScriptType] = useState<ScriptType>(initial?.scriptType ?? 'auto')
  const [quantity, setQuantity] = useState(initial ? String(initial.quantity).replace('.', ',') : '')
  const [avgPrice, setAvgPrice] = useState(initial?.avgPriceUsd ? String(initial.avgPriceUsd).replace('.', ',') : '')
  const [dropLegacy, setDropLegacy] = useState(false)
  const [increase, setIncrease] = useState<Increase>('compra')
  // Compra pré-preenchida com o preço de agora já em cache; transferência
  // começa vazia de propósito, porque o custo antigo só o dono sabe.
  const [buyPrice, setBuyPrice] = useState(() =>
    initial && prices ? inputNumber(unitPrice(initial.kind, prices).usd) : '',
  )
  const [oldCost, setOldCost] = useState('')
  const [error, setError] = useState('')

  // Trocar o tipo sozinho não é alteração: não há o que perder. Campo
  // preenchido (ou diferente do guardado) é, e a folha pergunta antes.
  const dirty = initial
    ? label !== initial.label ||
      source !== (initial.source ?? '') ||
      scriptType !== (initial.scriptType ?? 'auto') ||
      quantity !== String(initial.quantity).replace('.', ',') ||
      avgPrice !== (initial.avgPriceUsd ? String(initial.avgPriceUsd).replace('.', ',') : '') ||
      dropLegacy
    : !!(label.trim() || source.trim() || quantity.trim() || avgPrice.trim())

  const info = KIND_INFO[kind]
  const isXpub = kind === 'btc-onchain' && /^[xyz]pub/.test(source.trim())
  const preview = useMemo(
    () => (kind === 'btc-onchain' && source.trim() && !/^(bc1|[13])/.test(source.trim()) ? previewFirstAddress(source, scriptType) : null),
    [kind, source, scriptType],
  )

  // Preço médio manual envelhece: compra nova herdava em silêncio o preço
  // velho. Aumentou e já havia média em dólar, o formulário pergunta o que
  // foi a diferença. Diminuir mantém a média. Sem média guardada, o campo
  // de sempre vale para tudo e nada é perguntado.
  const parsedQty = parseNumber(quantity)
  const baseAvg = avgPrice.trim() ? parseNumber(avgPrice) : 0
  // L/P é só do BTC: caixa (USDC, DePix) não tem custo nem painel de aumento.
  const manualEdit = !!initial && !info.auto && info.btcBased && (initial.avgPriceUsd ?? 0) > 0
  const increased =
    manualEdit && !!initial && Number.isFinite(parsedQty) && parsedQty > initial.quantity && baseAvg > 0
  const decreased = manualEdit && !!initial && Number.isFinite(parsedQty) && parsedQty < initial.quantity
  const diffText = increase === 'compra' ? buyPrice : oldCost
  const diffPrice = diffText.trim() ? parseNumber(diffText) : NaN
  const newAvg =
    increased && initial
      ? increase === 'manter'
        ? baseAvg
        : Number.isFinite(diffPrice) && diffPrice > 0
          ? weightedAvgPrice(initial.quantity, baseAvg, parsedQty, diffPrice)
          : NaN
      : NaN

  function submit(e: FormEvent) {
    e.preventDefault()
    setError('')
    const src = source.trim()
    if (looksLikeSecret(src) || looksLikeSecret(label)) {
      return setError('Nunca insira seed, chave privada ou blinding key. Use apenas dados públicos.')
    }
    if (info.auto) {
      try {
        if (kind === 'btc-onchain') parseBtcSource(src, scriptType)
        else if (!isEvmAddress(src)) throw new Error('Endereço 0x inválido')
      } catch (err) {
        return setError(err instanceof Error ? err.message : 'Origem inválida')
      }
    }
    const script = kind === 'btc-onchain' && isXpub ? scriptType : undefined
    // O saldo guardado só continua valendo se a origem e o tipo de endereço
    // forem os mesmos; trocar só o tipo deriva outros endereços.
    const unchanged =
      !!initial && initial.source === src && (initial.scriptType ?? 'auto') === (script ?? 'auto')
    const qty = info.auto ? (unchanged && initial ? initial.quantity : 0) : parseNumber(quantity)
    if (!info.auto && (!Number.isFinite(qty) || qty < 0)) return setError('Quantidade inválida')
    // Caixa não edita custo: o que já estava guardado fica guardado e
    // ignorado, nunca apagado em silêncio ao salvar outra coisa.
    let avg = info.btcBased ? (avgPrice.trim() ? parseNumber(avgPrice) : 0) : (initial?.avgPriceUsd ?? 0)
    if (!Number.isFinite(avg) || avg < 0) return setError('Preço médio inválido')
    if (increased && initial) {
      if (increase !== 'manter' && (!Number.isFinite(diffPrice) || diffPrice <= 0)) {
        return setError(increase === 'compra' ? 'Informe o preço dessa compra' : 'Informe o custo antigo dessa parte')
      }
      avg = increase === 'manter' ? avg : weightedAvgPrice(initial.quantity, avg, qty, diffPrice)
    }

    const duplicate = info.auto
      ? findDuplicateSource(assets, { id: initial?.id ?? '', kind, source: src, scriptType: script })
      : undefined
    if (
      duplicate &&
      !window.confirm(
        duplicate.inside
          ? `Este endereço já está dentro de "${duplicate.asset.label}", então o saldo contaria duas vezes. Salvar mesmo assim?`
          : `"${duplicate.asset.label}" já usa esta origem, então o saldo contaria duas vezes. Salvar mesmo assim?`,
      )
    ) {
      return
    }

    onSave({
      id: initial?.id ?? crypto.randomUUID(),
      kind,
      label: label.trim().slice(0, 40) || info.name,
      source: info.auto ? src : undefined,
      scriptType: script,
      quantity: qty,
      // Legado em real preservado, salvo descarte explícito; nunca convertido.
      avgPriceBrl: dropLegacy ? 0 : (initial?.avgPriceBrl ?? 0),
      avgPriceUsd: avg > 0 ? avg : undefined,
      costDate: info.btcBased ? undefined : initial?.costDate,
      inEquivalent: initial?.inEquivalent,
      updatedAt: info.auto && unchanged ? initial?.updatedAt : undefined,
      addressCount: info.auto && unchanged ? initial?.addressCount : undefined,
      scanCache: info.auto && unchanged ? initial?.scanCache : undefined,
      txHistory: info.auto && unchanged ? initial?.txHistory : undefined,
      // Correção de preço não é cache: sobrevive até à troca de origem.
      txPrices: initial?.txPrices,
    })
  }

  return (
    <Modal
      title={initial ? 'Editar ativo' : 'Novo ativo'}
      size="large"
      dirty={dirty}
      onClose={onClose}
      footer={
        <div className="flex flex-col gap-2">
          {error && (
            <p role="alert" className="text-sm text-loss">
              {error}
            </p>
          )}
          <div className="flex gap-3">
            {initial && (
              <button
                type="button"
                onClick={() => window.confirm('Remover este ativo?') && onDelete(initial.id)}
                className="h-12 flex-1 rounded-xl border border-border text-loss"
              >
                Remover
              </button>
            )}
            <button type="submit" form="asset-form" className="h-12 flex-[2] rounded-xl bg-primary font-medium text-primary-foreground">
              Salvar
            </button>
          </div>
        </div>
      }
    >
      <form id="asset-form" onSubmit={submit} className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <span className="text-sm text-muted">Tipo</span>
          {/* Lista com o disco de cada moeda: é onde o ícone mais ajuda a
              escolher certo. Editando, o tipo não muda, então só ele. */}
          <div role="radiogroup" aria-label="Tipo" className="flex flex-col divide-y divide-border overflow-hidden rounded-xl bg-surface-2">
            {(initial ? [kind] : KINDS).map((k) => (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={kind === k}
                disabled={!!initial}
                onClick={() => setKind(k)}
                className="flex min-h-12 items-center gap-3 px-3 text-left text-[17px] active:bg-border/40"
              >
                <AssetIcon kind={k} size={32} />
                <span className="flex-1">{KIND_INFO[k].name}</span>
                {kind === k && <Check className="size-5 text-primary" aria-hidden />}
              </button>
            ))}
          </div>
        </div>

        <label className="flex flex-col gap-1.5">
          <span className="text-sm text-muted">Nome</span>
          <input autoComplete="off" value={label} onChange={(e) => setLabel(e.target.value)} placeholder={info.name} maxLength={40} className="field w-full bg-background" />
        </label>

        {info.auto ? (
          <label className="flex flex-col gap-1.5">
            <span className="text-sm text-muted">{info.hint}</span>
            <textarea
              value={source}
              onChange={(e) => setSource(e.target.value)}
              rows={3}
              spellCheck={false}
              autoComplete="off"
              autoCapitalize="off"
              autoCorrect="off"
              className="w-full rounded-xl border border-border bg-background p-3 font-mono outline-none focus:border-primary"
            />
            <span className="text-xs leading-relaxed text-muted">
              Apenas dados públicos. Nunca informe seed, chave privada ou blinding key.
            </span>
          </label>
        ) : (
          <>
            <label className="flex flex-col gap-1.5">
              <span className="text-sm text-muted">Quantidade ({info.unit})</span>
              <input autoComplete="off" inputMode="decimal" value={quantity} onChange={(e) => setQuantity(e.target.value)} placeholder="0,00" className="field w-full bg-background" />
              {decreased && <span className="text-xs text-muted">Diminuir não muda o preço médio.</span>}
            </label>
            {increased && initial && (
              <div className="flex flex-col gap-3 rounded-xl bg-surface-2 p-3">
                <span className="text-sm">
                  Aumentou {fmtQty(parsedQty - initial.quantity)} {info.unit}. O que foi?
                </span>
                <div role="radiogroup" aria-label="O que foi o aumento" className="flex flex-col">
                  {(
                    [
                      ['compra', 'Compra nova'],
                      ['transferencia', 'Transferência minha, já era meu'],
                      ['manter', 'Só corrigir, manter a média'],
                    ] as [Increase, string][]
                  ).map(([value, text]) => (
                    <button
                      key={value}
                      type="button"
                      role="radio"
                      aria-checked={increase === value}
                      onClick={() => setIncrease(value)}
                      className="flex min-h-11 items-center gap-2 text-left text-[15px]"
                    >
                      <span className="flex-1">{text}</span>
                      {increase === value && <Check className="size-5 text-primary" aria-hidden />}
                    </button>
                  ))}
                </div>
                {increase !== 'manter' && (
                  <label className="flex flex-col gap-1.5">
                    <span className="text-sm text-muted">
                      {increase === 'compra'
                        ? `Preço pago por ${info.unit} nessa compra (US$)`
                        : `Custo antigo por ${info.unit} (US$)`}
                    </span>
                    <input
                      autoComplete="off"
                      inputMode="decimal"
                      value={diffText}
                      onChange={(e) => (increase === 'compra' ? setBuyPrice(e.target.value) : setOldCost(e.target.value))}
                      placeholder="0,00"
                      className="field w-full bg-background"
                    />
                    <span className="text-xs leading-relaxed text-muted">
                      {increase === 'compra'
                        ? prices
                          ? 'Pré-preenchido com o preço de agora. Ajuste se comprou em outro dia.'
                          : 'Só o preço dessa parte, não a média inteira.'
                        : 'O preço de quando comprou, não o de hoje. O app não sabe de onde veio.'}
                    </span>
                  </label>
                )}
                {Number.isFinite(newAvg) && (
                  <span className="text-sm text-muted">
                    Nova média: US$ {fmtQty(newAvg, 6)} por {info.unit}
                  </span>
                )}
              </div>
            )}
          </>
        )}

        {isXpub && (
          <label className="flex flex-col gap-1.5">
            <span className="text-sm text-muted">Tipo de endereço</span>
            <select value={scriptType} onChange={(e) => setScriptType(e.target.value as ScriptType)} className="field w-full bg-background">
              {SCRIPTS.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
        )}

        {preview && (
          <p className="break-all rounded-lg bg-surface-2 p-3 font-mono text-xs leading-relaxed text-muted">
            Primeiro endereço: {preview}
          </p>
        )}

        {info.auto && initial && (
          <p className="text-xs text-muted">
            Saldo atual: {fmtQty(initial.quantity)} {info.unit}
            {initial.addressCount ? ` (${initial.addressCount} endereços consultados)` : ''}
          </p>
        )}

        {info.btcBased && (
        <label className="flex flex-col gap-1.5">
          <span className="text-sm text-muted">Preço médio pago por {info.unit} (US$)</span>
          <input autoComplete="off" inputMode="decimal" value={avgPrice} onChange={(e) => setAvgPrice(e.target.value)} placeholder="Opcional" disabled={increased} className="field w-full bg-background disabled:opacity-50" />
          {increased && <span className="text-xs text-muted">A nova média sai da resposta acima.</span>}
          {kind === 'btc-onchain' && (
            <span className="text-xs leading-relaxed text-muted">
              Se preencher, este preço médio vence o histórico automático de entradas.
            </span>
          )}
          {initial && initial.avgPriceBrl > 0 && !dropLegacy && (
            <span className="text-xs leading-relaxed text-muted">
              Preço antigo guardado: {fmtBrl(initial.avgPriceBrl)}, sem data, por isso não foi
              convertido. Informe o preço em dólar acima, ou{' '}
              <button type="button" onClick={() => setDropLegacy(true)} className="text-primary underline">
                descarte o preço antigo
              </button>
              .
            </span>
          )}
        </label>
        )}

        {info.auto && !initial && <p className="text-xs text-muted">O saldo será consultado ao tocar em atualizar.</p>}
      </form>
    </Modal>
  )
}
