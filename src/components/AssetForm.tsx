import { useMemo, useState, type FormEvent } from 'react'
import { Calendar, Check } from 'lucide-react'
import { isEvmAddress } from '../lib/base'
import { looksLikeInvoice, looksLikeSecret, parseBtcSource, previewFirstAddress } from '../lib/btc'
import { fmtAxisDay, fmtQty, fmtQty2, fmtSats, HIDDEN, parseNumber, toLocalDate } from '../lib/format'
import { MAX_PURCHASES, planLbtcEntry, type LbtcEntryReason } from '../lib/liquid'
import { KIND_INFO, findDuplicateSource } from '../lib/portfolio'
import type { Asset, AssetKind, LbtcPurchase, ScriptType } from '../lib/types'
import AssetIcon from './AssetIcon'
import Modal from './Modal'

interface Props {
  initial?: Asset
  assets: Asset[]
  /** Com saldos ocultos, editar esconde quantidade e origem — a regra é uma só. */
  hidden?: boolean
  /** `depixSpent` é o DePix pago na compra, para baixar junto, no mesmo salvar. `notice` é a confirmação para mostrar na hora. */
  onSave: (a: Asset, extra?: { depixSpent?: number; notice?: string }) => void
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

/**
 * Confirmação transitória ao guardar uma entrada de L-BTC: só sats, dia
 * e DePix — nunca custo. A data só aparece na compra, onde ela é
 * guardada; transferência e abertura não criam registro com data.
 */
export function formatEntryNotice(reason: LbtcEntryReason, entrySats: number, date: string | undefined, depixSpent?: number): string {
  const datePart =
    reason === 'compra' ? (date ? ` · ${fmtAxisDay(new Date(`${date}T12:00:00`).getTime())}` : ' · sem data') : ''
  const depixPart = depixSpent ? ` · ${fmtQty2(depixSpent)} DePix` : ''
  return `Registrado: +${fmtSats(entrySats)}${datePart}${depixPart}`
}

/**
 * Dia da compra de L-BTC, guardado no registro. Não preenche preço
 * nenhum: a data é só o dia em que os sats entraram, para o gráfico e
 * para o recibo. Sem data escolhida, o registro fica sem data.
 */
export function DayField({
  label,
  value,
  hint,
  hintChosen,
  disabled,
  max,
  min,
  onChange,
}: {
  label: string
  value: string
  hint: string
  hintChosen: string
  disabled?: boolean
  /** Último dia aceito; ausente é hoje. */
  max?: string
  /** Primeiro dia aceito; ausente é sem limite. */
  min?: string
  onChange: (d: string) => void
}) {
  return (
    <label className="flex min-w-0 flex-col gap-1.5">
      <span className="text-sm text-muted">{label}</span>
      {/* Vazio, o campo de data do iOS não mostra texto nenhum: era um
          retângulo preto sem dizer que dá para tocar. O rótulo e o
          calendário ficam por cima sem receber toque, então tocar em
          qualquer ponto abre o seletor nativo do próprio campo. */}
      <span className="relative block w-full min-w-0">
        <input
          type="date"
          autoComplete="off"
          max={max ?? toLocalDate(new Date())}
          min={min}
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          className="field block w-full max-w-full min-w-0 bg-background disabled:opacity-50"
        />
        {!value && (
          <span aria-hidden className="pointer-events-none absolute inset-y-0 left-4 flex items-center text-muted">
            Escolher o dia
          </span>
        )}
        <Calendar aria-hidden className="pointer-events-none absolute inset-y-0 right-4 my-auto size-[18px] text-muted" />
      </span>
      <span className="text-xs leading-relaxed text-muted">{value ? hintChosen : hint}</span>
    </label>
  )
}

export default function AssetForm({ initial, assets, hidden = false, onSave, onDelete, onClose }: Props) {
  // Esconder só vale para editar: criar não tem valor guardado para vazar,
  // e o digitado é dado novo do próprio usuário. Editando oculto, os campos
  // de valor mostram a máscara e travam — o estado guarda o valor real, então
  // salvar sem tocar neles não perde nada.
  const hideEditing = hidden && !!initial
  const [kind, setKind] = useState<AssetKind>(initial?.kind ?? 'btc-onchain')
  const [label, setLabel] = useState(initial?.label ?? '')
  const [source, setSource] = useState(initial?.source ?? '')
  const [scriptType, setScriptType] = useState<ScriptType>(initial?.scriptType ?? 'auto')
  // Quantidade manual em sats, para ativo baseado em BTC; caixa fica na
  // unidade dela. O que o cofre guarda continua em BTC — sats é só a
  // língua do campo, não do cofre.
  const [quantity, setQuantity] = useState(() => {
    if (!initial) return ''
    const info = KIND_INFO[initial.kind]
    return !info.auto && info.btcBased ? String(Math.round(initial.quantity * 1e8)) : String(initial.quantity).replace('.', ',')
  })
  // Criando, o saldo que já existe é a resposta mais comum: abertura é o
  // caminho leve. Aumentando, o padrão continua sendo compra nova.
  const [increase, setIncrease] = useState<LbtcEntryReason>(initial ? 'compra' : 'abertura')
  // DePix que saiu na compra de L-BTC; vazio é compra sem DePix.
  const [depixPaid, setDepixPaid] = useState('')
  // "Não sei a data": resposta explícita, nunca hoje inventado em silêncio.
  const [unknownDate, setUnknownDate] = useState(false)
  const [diffDate, setDiffDate] = useState('')
  const [error, setError] = useState('')

  const info = KIND_INFO[kind]
  const isBtcQty = !info.auto && info.btcBased

  // Trocar o tipo sozinho não é alteração: não há o que perder. Campo
  // preenchido (ou diferente do guardado) é, e a folha pergunta antes.
  const dirty = initial
    ? label !== initial.label ||
      source !== (initial.source ?? '') ||
      scriptType !== (initial.scriptType ?? 'auto') ||
      quantity !==
        (isBtcQty ? String(Math.round(initial.quantity * 1e8)) : String(initial.quantity).replace('.', ','))
    : !!(label.trim() || source.trim() || quantity.trim())

  const isXpub = kind === 'btc-onchain' && /^[xyz]pub/.test(source.trim())
  const preview = useMemo(
    () => (kind === 'btc-onchain' && source.trim() && !/^(bc1|[13])/.test(source.trim()) ? previewFirstAddress(source, scriptType) : null),
    [kind, source, scriptType],
  )

  // Sats inteiros, sem poeira de ponto flutuante: a quantidade do cofre
  // continua em BTC, e a conversão é só na borda do formulário.
  const parsedSats = isBtcQty ? parseNumber(quantity) : Number.NaN
  const parsedQty = isBtcQty ? (Number.isInteger(parsedSats) ? parsedSats / 1e8 : Number.NaN) : parseNumber(quantity)
  const initialSats = initial ? Math.round(initial.quantity * 1e8) : 0
  const manualEdit = !!initial && !info.auto && info.btcBased
  const increased = manualEdit && isBtcQty && Number.isInteger(parsedSats) && parsedSats > initialSats
  const decreased = manualEdit && isBtcQty && Number.isInteger(parsedSats) && parsedSats < initialSats
  // Gesto unificado do L-BTC: criando ou aumentando, o mesmo painel, com
  // as mesmas perguntas. Na criação, a entrada é a quantidade inteira;
  // no aumento, só a diferença. Diminuir não pergunta nada, como antes.
  const isLbtc = kind === 'lbtc' && !info.auto
  const lbtcPanel = isLbtc && (!initial || increased)
  const entrySats = lbtcPanel ? (initial ? parsedSats - initialSats : parsedSats) : 0
  const hasEntry = lbtcPanel && entrySats > 0

  // Só a compra guarda data: transferência não cria registro, e abertura
  // é sem data por definição. A data da transferência é a da compra
  // original, mas não é guardada em lugar nenhum.
  const purchaseDate = increase === 'compra' && !unknownDate && diffDate ? diffDate : undefined
  const depixValue = depixPaid.trim() ? parseNumber(depixPaid) : 0
  const depixAsset = assets.find((a) => a.kind === 'depix')

  function submit(e: FormEvent) {
    e.preventDefault()
    setError('')
    const src = source.trim()
    if (looksLikeInvoice(src) || looksLikeInvoice(label)) {
      return setError('Isso parece uma invoice ou chave. O Vigia só acompanha saldos e nunca guarda segredo — dê só um nome ao ativo.')
    }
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
    const qty = info.auto ? (unchanged && initial ? initial.quantity : 0) : parsedQty
    if (!info.auto && (!Number.isFinite(qty) || qty < 0)) return setError('Quantidade inválida')
    // O preço guardado é dado congelado desde a remoção do L/P: o
    // formulário não pergunta, não calcula e não muda — só carrega o que
    // já estava, para o backup antigo abrir inteiro e nada se perder.
    let purchase: LbtcPurchase | undefined
    let depixSpent: number | undefined
    let notice: string | undefined
    if (lbtcPanel && hasEntry) {
      const plan = planLbtcEntry({
        reason: increase,
        entrySats,
        depixPaid: depixValue,
        depixBalance: depixAsset?.quantity,
        date: purchaseDate,
      })
      if ('error' in plan) return setError(plan.error)
      purchase = plan.purchase
      depixSpent = plan.depixSpent
      notice = formatEntryNotice(increase, entrySats, purchaseDate, depixSpent)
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

    onSave(
      {
        id: initial?.id ?? crypto.randomUUID(),
        kind,
        label: label.trim().slice(0, 40) || info.name,
        source: info.auto ? src : undefined,
        scriptType: script,
        quantity: qty,
        avgPriceUsd: initial?.avgPriceUsd,
        updatedAt: info.auto && unchanged ? initial?.updatedAt : undefined,
        addressCount: info.auto && unchanged ? initial?.addressCount : undefined,
        scanCache: info.auto && unchanged ? initial?.scanCache : undefined,
        txHistory: info.auto && unchanged ? initial?.txHistory : undefined,
        // Correção de preço não é cache: sobrevive até à troca de origem.
        txPrices: initial?.txPrices,
        // Rótulo manual também não é cache: largá-lo aqui apagaria as
        // correções na primeira edição de um on-chain.
        txLabels: initial?.txLabels,
        // Caminho de salvar carrega os campos guardados: o formulário
        // não os mostra nem os muda, mas largá-los aqui apagaria em
        // silêncio no primeiro salvar — foi assim que editar um on-chain
        // perdia as transferências ligadas.
        liquidLinks: initial?.liquidLinks,
        // Compras registradas: só L-BTC; o resto fica como estava.
        purchases:
          kind === 'lbtc'
            ? purchase
              ? [...(initial?.purchases ?? []), purchase].slice(-MAX_PURCHASES)
              : initial?.purchases
            : undefined,
        // Recargas registradas: só Lightning; editar o ativo não as apaga.
        topUps: kind === 'lightning' ? initial?.topUps : undefined,
      },
      { ...(depixSpent ? { depixSpent } : {}), ...(notice ? { notice } : {}) },
    )
  }

  const nameField = (
    <label className="flex min-w-0 flex-col gap-1.5">
      <span className="text-sm text-muted">Nome</span>
      <input autoComplete="off" value={label} onChange={(e) => setLabel(e.target.value)} placeholder={info.name} maxLength={40} className="field w-full min-w-0 bg-background" />
    </label>
  )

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

        {/* Manual: nome e quantidade na mesma fileira, o resto embaixo.
            Colunas fixas com min-w-0: nome longo rola dentro do campo e
            nunca empurra a quantidade. Automático não tem quantidade:
            nome inteiro e endereço/xpub inteiro embaixo, sem apertar. */}
        {info.auto ? (
          nameField
        ) : (
          <div className="grid grid-cols-[1.15fr_1fr] gap-3">
            {nameField}
            <label className="flex min-w-0 flex-col gap-1.5">
              <span className="text-sm text-muted">Qtd. ({isBtcQty ? 'sats' : info.unit})</span>
              <input
                autoComplete="off"
                inputMode={isBtcQty ? 'numeric' : 'decimal'}
                value={hideEditing ? HIDDEN : quantity}
                disabled={hideEditing}
                aria-label={hideEditing ? 'Quantidade oculta' : undefined}
                onChange={(e) => setQuantity(e.target.value)}
                placeholder="0"
                className="field w-full min-w-0 bg-background"
              />
              {isBtcQty && !hideEditing && Number.isInteger(parsedSats) && parsedSats > 0 && (
                <span className="text-xs text-muted">≈ {fmtQty(parsedSats / 1e8, 8)} BTC</span>
              )}
            </label>
          </div>
        )}
        {decreased && <span className="-mt-2 text-xs text-muted">Diminuir só muda a quantidade.</span>}
        {!info.auto && <span className="text-xs text-muted">{info.hint}</span>}
        {!info.auto && (
          <span className="-mt-2 text-xs text-muted">O nome é só um nome. Nunca cole invoice, seed ou chave.</span>
        )}
        {kind === 'lightning' && !initial && (
          <span className="-mt-2 text-xs text-muted">
            Saldo que já tinha: entra sem data e sem registro. Recargas futuras se registram no detalhe do ativo.
          </span>
        )}
        {kind === 'lightning' && initial && (
          <span className="-mt-2 text-xs text-muted">
            Mudar a quantidade aqui só ajusta o saldo, sem data e sem registro. Recarga com data é no detalhe do ativo.
          </span>
        )}

        {info.auto ? (
          <label className="flex flex-col gap-1.5">
            <span className="text-sm text-muted">{info.hint}</span>
            <textarea
              value={hideEditing ? HIDDEN : source}
              disabled={hideEditing}
              aria-label={hideEditing ? 'Origem oculta' : undefined}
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
          lbtcPanel && (
            <div className="flex flex-col gap-3 rounded-xl bg-surface-2 p-3">
              <span className="text-sm">
                {initial
                  ? `Aumentou ${fmtSats(entrySats)}. O que foi?`
                  : hasEntry
                    ? `Entraram ${fmtSats(entrySats)}. O que foi?`
                    : 'O que foi isso?'}
              </span>
              <div role="radiogroup" aria-label="O que foi isso" className="flex flex-col">
                {(
                  initial
                    ? ([
                        ['compra', 'Compra nova'],
                        ['transferencia', 'Transferência minha, já era meu'],
                        ['manter', 'Só corrigir a quantidade'],
                      ] as [LbtcEntryReason, string][])
                    : ([
                        ['compra', 'Compra nova'],
                        ['transferencia', 'Transferência minha, já era meu'],
                        ['abertura', 'Saldo que eu já tinha'],
                      ] as [LbtcEntryReason, string][])
                ).map(([value, text]) => (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={increase === value}
                    onClick={() => {
                      setIncrease(value)
                      setDiffDate('')
                      setUnknownDate(false)
                    }}
                    className="flex min-h-11 items-center gap-2 text-left text-[15px]"
                  >
                    <span className="flex-1">{text}</span>
                    {increase === value && <Check className="size-5 text-primary" aria-hidden />}
                  </button>
                ))}
              </div>
              {!hasEntry && <span className="text-xs text-muted">Informe a quantidade acima para registrar a entrada.</span>}
              {hasEntry && increase !== 'manter' && increase !== 'abertura' && (
                <>
                  <DayField
                    label={increase === 'compra' ? 'Dia dessa compra' : 'Dia da compra original (opcional)'}
                    value={diffDate}
                    hint={
                      increase === 'compra'
                        ? 'Sem data: o registro fica sem dia e sem marca no gráfico.'
                        : 'Opcional. A transferência não cria registro nem marca no gráfico.'
                    }
                    hintChosen={
                      increase === 'compra'
                        ? 'O registro fica com este dia e aparece no gráfico.'
                        : 'Dia da compra original.'
                    }
                    disabled={unknownDate}
                    onChange={(d) => {
                      setUnknownDate(false)
                      setDiffDate(d)
                    }}
                  />
                  {increase === 'compra' && (
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={unknownDate}
                      onClick={() => {
                        setUnknownDate(!unknownDate)
                        if (!unknownDate) setDiffDate('')
                      }}
                      className="flex min-h-11 items-center gap-2 text-left text-[15px]"
                    >
                      <span className="flex-1">Não sei a data</span>
                      {unknownDate && <Check className="size-5 text-primary" aria-hidden />}
                    </button>
                  )}
                  {increase === 'compra' && (
                    <label className="flex flex-col gap-1.5">
                      <span className="text-sm text-muted">DePix pago nessa compra (opcional)</span>
                      <input
                        autoComplete="off"
                        inputMode="decimal"
                        value={depixPaid}
                        onChange={(e) => setDepixPaid(e.target.value)}
                        placeholder="0,00"
                        className="field w-full bg-background"
                      />
                      <span className="text-xs leading-relaxed text-muted">
                        {depixAsset
                          ? `Sai do seu DePix (saldo ${fmtQty2(depixAsset.quantity)}).`
                          : 'Sem ativo DePix cadastrado: o saldo não será baixado.'}
                      </span>
                    </label>
                  )}
                </>
              )}
            </div>
          )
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

        {preview && !hideEditing && (
          <p className="break-all rounded-lg bg-surface-2 p-3 font-mono text-xs leading-relaxed text-muted">
            Primeiro endereço: {preview}
          </p>
        )}

        {info.auto && initial && !hideEditing && (
          <p className="text-xs text-muted">
            Saldo atual: {fmtQty(initial.quantity)} {info.unit}
            {initial.addressCount ? ` (${initial.addressCount} endereços consultados)` : ''}
          </p>
        )}

        {info.auto && !initial && <p className="text-xs text-muted">O saldo será consultado ao tocar em atualizar.</p>}
      </form>
    </Modal>
  )
}
