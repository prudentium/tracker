import { useMemo, useState, type FormEvent } from 'react'
import { Calendar, Check } from 'lucide-react'
import { isEvmAddress } from '../lib/base'
import { looksLikeSecret, parseBtcSource, previewFirstAddress } from '../lib/btc'
import { fmtBrl, fmtDay, fmtQty, fmtSats, fmtUsd, parseNumber, toLocalDate } from '../lib/format'
import { MAX_PURCHASES, applyLbtcOutflow, planLbtcEntry, realCostUsdPerBtc } from '../lib/liquid'
import { btcPriceOn, priceOn, weightedAvgPrice, type BtcDayPrice } from '../lib/pl'
import { KIND_INFO, findDuplicateSource, unitPrice } from '../lib/portfolio'
import type { Asset, AssetKind, LbtcPurchase, PriceHistory, Prices, ScriptType } from '../lib/types'
import AssetIcon from './AssetIcon'
import Modal from './Modal'

interface Props {
  initial?: Asset
  assets: Asset[]
  /** Preços já em cache, só para pré-preencher; nenhuma consulta nova. */
  prices?: Prices
  /** Série ampla já guardada: o dia da compra é casado aqui, nunca consultado. */
  history?: PriceHistory
  /** `depixSpent` é o DePix pago na compra, para baixar junto, no mesmo salvar. */
  onSave: (a: Asset, extra?: { depixSpent?: number }) => void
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
 * O que foi a entrada de sats no L-BTC, criando ou aumentando. O app não
 * adivinha: o mesmo gesto, sempre igual. `abertura` é o saldo que já
 * existia, sem data e sem compra inventada; `manter` só corrige a
 * quantidade de um ativo que já existe.
 */
type Increase = 'compra' | 'transferencia' | 'abertura' | 'manter'

/** Número para campo editável: centavos no grande, casas no pequeno. */
const inputNumber = (v: number) => String(Number(v.toFixed(v >= 1 ? 2 : 6))).replace('.', ',')

/**
 * Dia que preenche o preço logo abaixo. Na compra de L-BTC, a data é
 * guardada no registro e mostrada no detalhe — nunca some ao salvar.
 * Nos outros manuais, a data só preenche o preço; o que fica no cofre é
 * o preço em dólar, editável. Sem preço guardado para o dia, diz isso e
 * o campo manual continua valendo.
 */
function DayField({
  label,
  value,
  result,
  hint,
  disabled,
  onChange,
}: {
  label: string
  value: string
  result?: BtcDayPrice
  hint: string
  disabled?: boolean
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
          max={toLocalDate(new Date())}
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
      <span className="text-xs leading-relaxed text-muted">
        {!value || !result
          ? hint
          : 'error' in result
            ? result.error === 'futura'
              ? 'Esse dia ainda não chegou. O preço pode ser informado à mão abaixo.'
              : 'Sem preço guardado para esse dia. Informe o preço à mão abaixo.'
            : `BTC em ${fmtDay(result.date)}: ${fmtUsd(result.usd)}. Preencheu o preço abaixo; ajuste se pagou outro valor.`}
      </span>
    </label>
  )
}

export default function AssetForm({ initial, assets, prices, history, onSave, onDelete, onClose }: Props) {
  const [kind, setKind] = useState<AssetKind>(initial?.kind ?? 'btc-onchain')
  const [label, setLabel] = useState(initial?.label ?? '')
  const [source, setSource] = useState(initial?.source ?? '')
  const [scriptType, setScriptType] = useState<ScriptType>(initial?.scriptType ?? 'auto')
  const [quantity, setQuantity] = useState(initial ? String(initial.quantity).replace('.', ',') : '')
  const [avgPrice, setAvgPrice] = useState(initial?.avgPriceUsd ? String(initial.avgPriceUsd).replace('.', ',') : '')
  const [dropLegacy, setDropLegacy] = useState(false)
  // Criando, o saldo que já existe é a resposta mais comum: abertura é o
  // caminho leve. Aumentando, o padrão continua sendo compra nova.
  const [increase, setIncrease] = useState<Increase>(initial ? 'compra' : 'abertura')
  // Compra pré-preenchida com o preço de agora já em cache; transferência
  // começa vazia de propósito, porque o custo antigo só o dono sabe.
  const [buyPrice, setBuyPrice] = useState(() =>
    prices ? inputNumber(unitPrice(initial?.kind ?? 'lbtc', prices).usd) : '',
  )
  const [oldCost, setOldCost] = useState('')
  // DePix que saiu na compra de L-BTC; vazio é mercado na entrada.
  const [depixPaid, setDepixPaid] = useState('')
  // "Não sei a data": resposta explícita, nunca hoje inventado em silêncio.
  const [unknownDate, setUnknownDate] = useState(false)
  // Dia que preenche o preço nos outros manuais; no L-BTC, a data da
  // compra vive no painel unificado e é guardada no registro.
  const [avgDate, setAvgDate] = useState('')
  const [diffDate, setDiffDate] = useState('')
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
  // L-BTC pergunta mesmo sem médio guardado: a primeira compra com DePix é
  // justamente como o médio nasce; sem médio, o velho entra com custo zero.
  const manualEdit = !!initial && !info.auto && info.btcBased && ((initial.avgPriceUsd ?? 0) > 0 || kind === 'lbtc')
  const increased =
    manualEdit && !!initial && Number.isFinite(parsedQty) && parsedQty > initial.quantity && (baseAvg > 0 || kind === 'lbtc')
  const decreased = manualEdit && !!initial && Number.isFinite(parsedQty) && parsedQty < initial.quantity
  // Gesto unificado do L-BTC: criando ou aumentando, o mesmo painel, com
  // as mesmas perguntas. Na criação, a entrada é a quantidade inteira;
  // no aumento, só a diferença. Diminuir não pergunta nada, como antes.
  const isLbtc = kind === 'lbtc' && !info.auto
  const lbtcPanel = isLbtc && (!initial || increased)
  const entrySats = lbtcPanel
    ? Math.round((initial ? parsedQty - initial.quantity : parsedQty) * 1e8)
    : 0
  const hasEntry = lbtcPanel && entrySats > 0
  const diffText = increase === 'compra' ? buyPrice : increase === 'abertura' ? avgPrice : oldCost
  const diffPrice = diffText.trim() ? parseNumber(diffText) : NaN

  // Compra de L-BTC com DePix pago: o custo real sai do câmbio do dia da
  // compra, já guardado no aparelho — nunca de consulta por data. Sem
  // dia escolhido, o câmbio é o de hoje e o registro fica sem data, dito
  // na tela — nunca hoje inventado em silêncio. Sem DePix, vale o preço
  // do campo, mercado na entrada, como antes.
  const isLbtcBuy = hasEntry && increase === 'compra'
  const diffSats = isLbtcBuy ? entrySats : 0
  const depixValue = depixPaid.trim() ? parseNumber(depixPaid) : 0
  const purchaseDate = isLbtcBuy && !unknownDate && diffDate ? diffDate : undefined
  const fx = isLbtcBuy ? priceOn(history?.usdcBrl ?? [], purchaseDate ?? toLocalDate(new Date())) : undefined
  const realPrice =
    isLbtcBuy && depixValue > 0 ? realCostUsdPerBtc(depixValue, diffSats, fx ?? Number.NaN) : undefined
  const depixAsset = assets.find((a) => a.kind === 'depix')
  /** Preço desta parte: custo real com DePix, senão o do campo. */
  const effDiffPrice = isLbtcBuy && realPrice !== undefined ? realPrice : diffPrice
  const newAvg =
    lbtcPanel && hasEntry
      ? increase === 'manter' || increase === 'abertura'
        ? baseAvg
        : increase === 'transferencia' && !initial
          ? Number.isFinite(diffPrice) && diffPrice > 0
            ? diffPrice
            : NaN
          : Number.isFinite(effDiffPrice) && effDiffPrice > 0
            ? weightedAvgPrice(initial?.quantity ?? 0, baseAvg, parsedQty, effDiffPrice)
            : NaN
      : increased && initial
        ? increase === 'manter'
          ? baseAvg
          : Number.isFinite(effDiffPrice) && effDiffPrice > 0
            ? weightedAvgPrice(initial.quantity, baseAvg, parsedQty, effDiffPrice)
            : NaN
        : NaN

  const dayResult = (d: string) => (d ? btcPriceOn(history?.btcUsd ?? [], d) : undefined)
  // Diminuir L-BTC consome as compras mais antigas primeiro: o médio que
  // fica é o custo do que restou, e a prévia mostra antes de salvar.
  // Médio editado à mão na mesma edição vence a prévia, por isso ela só
  // aparece com o campo intocado.
  const decreaseSats =
    decreased && initial ? Math.round(initial.quantity * 1e8) - Math.round(parsedQty * 1e8) : 0
  const decreaseAvg =
    decreased && initial && kind === 'lbtc' && decreaseSats > 0 && baseAvg === (initial.avgPriceUsd ?? 0)
      ? applyLbtcOutflow(initial, decreaseSats).avgPriceUsd
      : undefined
  /** Dia escolhido preenche o preço; sem preço guardado, não apaga o que havia. */
  const pickDay = (d: string, setDate: (d: string) => void, setPrice: (v: string) => void) => {
    setDate(d)
    const r = dayResult(d)
    if (r && !('error' in r)) setPrice(inputNumber(r.usd))
  }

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
    // Gesto unificado do L-BTC: criando ou aumentando, a mesma resposta
    // vale — o plano é puro e testável em liquid.ts. Sem entrada
    // (quantidade vazia ou zero), nada disto vale.
    let purchase: LbtcPurchase | undefined
    let depixSpent: number | undefined
    if (lbtcPanel && hasEntry) {
      const plan = planLbtcEntry({
        reason: increase,
        entrySats,
        oldQuantityBtc: initial?.quantity ?? 0,
        oldAvgUsd: initial?.avgPriceUsd ?? 0,
        fieldPriceUsd: increase === 'abertura' ? baseAvg : diffPrice,
        depixPaid: depixValue,
        depixBalance: depixAsset?.quantity,
        fxBrlPerUsd: fx,
        date: purchaseDate,
      })
      if ('error' in plan) return setError(plan.error)
      avg = plan.avgPriceUsd ?? 0
      purchase = plan.purchase
      depixSpent = plan.depixSpent
    } else if (increased && initial) {
      if (increase !== 'manter') {
        if (!Number.isFinite(effDiffPrice) || effDiffPrice <= 0) {
          return setError(increase === 'compra' ? 'Informe o preço dessa compra' : 'Informe o custo antigo dessa parte')
        }
      }
      avg = increase === 'manter' ? avg : weightedAvgPrice(initial.quantity, avg, qty, effDiffPrice)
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
      // Compras registradas: só L-BTC; o resto fica como estava.
      purchases:
        kind === 'lbtc'
          ? purchase
            ? [...(initial?.purchases ?? []), purchase].slice(-MAX_PURCHASES)
            : initial?.purchases
          : undefined,
    }, depixSpent ? { depixSpent } : undefined)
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
              <span className="text-sm text-muted">Qtd. ({info.unit})</span>
              <input autoComplete="off" inputMode="decimal" value={quantity} onChange={(e) => setQuantity(e.target.value)} placeholder="0,00" className="field w-full min-w-0 bg-background" />
            </label>
          </div>
        )}
        {decreased && (
          <span className="-mt-2 text-xs text-muted">
            {kind === 'lbtc'
              ? decreaseAvg !== undefined
                ? `Diminuir consome as compras mais antigas. Nova média: US$ ${fmtQty(decreaseAvg, 6)} por ${info.unit}.`
                : 'Diminuir consome as compras mais antigas; o médio passa a ser o custo do que restou.'
              : 'Diminuir não muda o preço médio.'}
          </span>
        )}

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
          lbtcPanel && (
              <div className="flex flex-col gap-3 rounded-xl bg-surface-2 p-3">
                <span className="text-sm">
                  {initial
                    ? `Aumentou ${fmtQty(parsedQty - initial.quantity)} ${info.unit}. O que foi?`
                    : hasEntry
                      ? `Entraram ${fmtQty(parsedQty)} ${info.unit}. O que foi?`
                      : 'O que foi isso?'}
                </span>
                <div role="radiogroup" aria-label="O que foi isso" className="flex flex-col">
                  {(
                    initial
                      ? ([
                          ['compra', 'Compra nova'],
                          ['transferencia', 'Transferência minha, já era meu'],
                          ['manter', 'Só corrigir, manter a média'],
                        ] as [Increase, string][])
                      : ([
                          ['compra', 'Compra nova'],
                          ['transferencia', 'Transferência minha, já era meu'],
                          ['abertura', 'Saldo que eu já tinha'],
                        ] as [Increase, string][])
                  ).map(([value, text]) => (
                    <button
                      key={value}
                      type="button"
                      role="radio"
                      aria-checked={increase === value}
                      onClick={() => { setIncrease(value); setDiffDate(''); setUnknownDate(false) }}
                      className="flex min-h-11 items-center gap-2 text-left text-[15px]"
                    >
                      <span className="flex-1">{text}</span>
                      {increase === value && <Check className="size-5 text-primary" aria-hidden />}
                    </button>
                  ))}
                </div>
                {!hasEntry && (
                  <span className="text-xs text-muted">Informe a quantidade acima para registrar a entrada.</span>
                )}
                {hasEntry && increase !== 'manter' && increase !== 'abertura' && (
                  <>
                  <DayField
                    label={increase === 'compra' ? 'Dia dessa compra' : 'Dia da compra original (opcional)'}
                    value={diffDate}
                    result={
                      increase === 'compra' && realPrice !== undefined
                        ? undefined
                        : dayResult(diffDate)
                    }
                    hint={
                      increase === 'compra'
                        ? unknownDate
                          ? 'Sem data: o registro fica sem dia e sem degrau inventado.'
                          : 'O câmbio e o preço do dia saem do que o app já guardou. Sem dia, fica sem data.'
                        : 'Preenche o preço dessa parte com o BTC daquele dia, do que o app já guardou.'
                    }
                    disabled={unknownDate}
                    onChange={(d) => { setUnknownDate(false); pickDay(d, setDiffDate, increase === 'compra' ? setBuyPrice : setOldCost) }}
                  />
                  {increase === 'compra' && (
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={unknownDate}
                      onClick={() => { setUnknownDate(!unknownDate); if (!unknownDate) setDiffDate('') }}
                      className="flex min-h-11 items-center gap-2 text-left text-[15px]"
                    >
                      <span className="flex-1">Não sei a data</span>
                      {unknownDate && <Check className="size-5 text-primary" aria-hidden />}
                    </button>
                  )}
                  {increase === 'compra' && (
                    <>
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
                            ? `Sai do seu DePix (saldo ${fmtQty(depixAsset.quantity, 2)}). Com ele, o custo é o real, com spread e taxas dentro.`
                            : 'Sem ativo DePix cadastrado: o saldo não será baixado, mas o custo real ainda é calculado.'}
                        </span>
                      </label>
                      {depixValue > 0 && (
                        <span className="text-sm text-muted">
                          {realPrice !== undefined
                            ? `Custo real: ${fmtUsd(realPrice)} por BTC · ${fmtSats(diffSats)} por ${fmtQty(depixValue, 2)} DePix.`
                            : fx === undefined
                              ? 'Sem câmbio guardado para esse dia. Atualize os preços e tente de novo, ou apague o DePix pago para usar o mercado do dia.'
                              : 'DePix pago inválido.'}
                        </span>
                      )}
                    </>
                  )}
                  {!(increase === 'compra' && realPrice !== undefined) && (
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
                  </>
                )}
                {hasEntry && increase === 'abertura' && (
                  <label className="flex flex-col gap-1.5">
                    <span className="text-sm text-muted">Preço médio pago por {info.unit} (US$) (opcional)</span>
                    <input
                      autoComplete="off"
                      inputMode="decimal"
                      value={avgPrice}
                      onChange={(e) => setAvgPrice(e.target.value)}
                      placeholder="Opcional"
                      className="field w-full bg-background"
                    />
                    <span className="text-xs leading-relaxed text-muted">
                      Opcional. Sem ele, o L/P fica sem custo conhecido — e o saldo entra como abertura, sem data e sem degrau.
                    </span>
                  </label>
                )}
                {Number.isFinite(newAvg) && newAvg > 0 && (
                  <span className="text-sm text-muted">
                    Nova média: US$ {fmtQty(newAvg, 6)} por {info.unit}
                  </span>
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
        <>
        {/* Só manual e fora do L-BTC: no on-chain o histórico automático já
            sabe os dias de cada entrada, e um dia só por cima seria pior,
            não melhor. No L-BTC a data vive no painel unificado, onde é
            guardada — este campo aqui só preenchia o preço e sumia. */}
        {!info.auto && !increased && kind !== 'lbtc' && (
          <DayField
            label="Dia da compra (opcional)"
            value={avgDate}
            result={dayResult(avgDate)}
            hint="Preenche o preço médio com o BTC daquele dia, do que o app já guardou, sem consultar ninguém. Compras em vários dias: um dia só é aproximação."
            onChange={(d) => pickDay(d, setAvgDate, setAvgPrice)}
          />
        )}
        {/* Na criação do L-BTC o preço mora no painel unificado: compra e
            transferência têm o campo delas, abertura tem o campo dela. */}
        {!( !initial && kind === 'lbtc') && (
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
        </>
        )}

        {info.auto && !initial && <p className="text-xs text-muted">O saldo será consultado ao tocar em atualizar.</p>}
      </form>
    </Modal>
  )
}
