import { useMemo, useState, type FormEvent } from 'react'
import { Check } from 'lucide-react'
import { isEvmAddress } from '../lib/base'
import { looksLikeSecret, parseBtcSource, previewFirstAddress } from '../lib/btc'
import { fmtBrl, fmtQty, parseNumber } from '../lib/format'
import { KIND_INFO, findDuplicateSource } from '../lib/portfolio'
import type { Asset, AssetKind, ScriptType } from '../lib/types'
import AssetIcon from './AssetIcon'
import Modal from './Modal'

interface Props {
  initial?: Asset
  assets: Asset[]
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

export default function AssetForm({ initial, assets, onSave, onDelete, onClose }: Props) {
  const [kind, setKind] = useState<AssetKind>(initial?.kind ?? 'btc-onchain')
  const [label, setLabel] = useState(initial?.label ?? '')
  const [source, setSource] = useState(initial?.source ?? '')
  const [scriptType, setScriptType] = useState<ScriptType>(initial?.scriptType ?? 'auto')
  const [quantity, setQuantity] = useState(initial ? String(initial.quantity).replace('.', ',') : '')
  const [avgPrice, setAvgPrice] = useState(initial?.avgPriceUsd ? String(initial.avgPriceUsd).replace('.', ',') : '')
  const [dropLegacy, setDropLegacy] = useState(false)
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
    const avg = avgPrice.trim() ? parseNumber(avgPrice) : 0
    if (!Number.isFinite(avg) || avg < 0) return setError('Preço médio inválido')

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
          <label className="flex flex-col gap-1.5">
            <span className="text-sm text-muted">Quantidade ({info.unit})</span>
            <input autoComplete="off" inputMode="decimal" value={quantity} onChange={(e) => setQuantity(e.target.value)} placeholder="0,00" className="field w-full bg-background" />
          </label>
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

        <label className="flex flex-col gap-1.5">
          <span className="text-sm text-muted">Preço médio pago por {info.unit} (US$)</span>
          <input autoComplete="off" inputMode="decimal" value={avgPrice} onChange={(e) => setAvgPrice(e.target.value)} placeholder="Opcional" className="field w-full bg-background" />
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


        {info.auto && !initial && <p className="text-xs text-muted">O saldo será consultado ao tocar em atualizar.</p>}
      </form>
    </Modal>
  )
}
