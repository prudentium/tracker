/**
 * Compra de L-BTC registrada à mão: sats que entraram, DePix que saiu.
 * Nada aqui vai para a rede: o câmbio do dia vem da série já guardada no
 * aparelho, e o custo real sai do que foi de fato pago, não de uma
 * cotação de fora. A transferência ligada segue o mesmo espírito: marcar
 * uma entrada on-chain como vinda do Liquid é dizer de onde ela veio, e
 * o custo é carregado do que já foi registrado — nunca adivinhado.
 */
import { fmtQty, toLocalDate } from './format'
import { isInflow, weightedAvgPrice } from './pl'
import type { Asset, LbtcPurchase, LiquidLink } from './types'

/** Teto de registros por ativo: folga para anos de compras, sem pesar o cofre. */
export const MAX_PURCHASES = 2000

/** Teto de transferências ligadas por ativo on-chain. */
export const MAX_LIQUID_LINKS = 2000

/**
 * Custo real efetivo por BTC, em dólar: DePix pago convertido pelo câmbio
 * do dia da compra (R$ por US$). 1 DePix = R$ 1, então o dólar pago é
 * DePix ÷ câmbio, e o custo por BTC divide pelos sats que entraram.
 * Spread e taxas já estão dentro, porque é o que foi de fato pago.
 */
export function realCostUsdPerBtc(depixPaid: number, sats: number, fxBrlPerUsd: number): number | undefined {
  if (!Number.isFinite(depixPaid) || !Number.isFinite(sats) || !Number.isFinite(fxBrlPerUsd)) return undefined
  if (depixPaid <= 0 || sats <= 0 || fxBrlPerUsd <= 0) return undefined
  return depixPaid / fxBrlPerUsd / (sats / 1e8)
}

/**
 * Monta o registro da compra. `real` só quando houve DePix pago. A data é
 * a escolhida — ou ausente, quando não é conhecida. Nunca se preenche
 * hoje em silêncio: compra sem data fica sem data.
 */
export function lbtcPurchase(date: string | undefined, sats: number, usdPerBtc: number, depix?: number): LbtcPurchase {
  const paid = depix !== undefined && depix > 0 ? depix : undefined
  return { ...(date ? { date } : {}), sats, ...(paid !== undefined ? { depix: paid } : {}), usdPerBtc, real: paid !== undefined }
}

/**
 * O que foi a entrada de sats no L-BTC. O app não adivinha: o mesmo gesto
 * vale criando ou aumentando. `abertura` é o saldo que já existia, sem
 * data e sem compra inventada; `manter` só corrige a quantidade.
 */
export type LbtcEntryReason = 'compra' | 'transferencia' | 'abertura' | 'manter'

export interface LbtcEntryInput {
  reason: LbtcEntryReason
  /** Sats que entraram (a quantidade inteira na criação, a diferença no aumento). */
  entrySats: number
  /** Quantidade guardada em BTC (0 na criação). */
  oldQuantityBtc: number
  /** Preço médio guardado em USD (0 sem médio). */
  oldAvgUsd: number
  /** Preço do campo em USD: compra, custo antigo ou médio da abertura. */
  fieldPriceUsd: number
  /** DePix pago na compra; 0 é mercado na entrada. */
  depixPaid: number
  /** Saldo DePix guardado; ausente sem ativo DePix. */
  depixBalance?: number
  /** Câmbio R$ por US$ do dia da compra (ou de hoje, sem data); ausente sem câmbio guardado. */
  fxBrlPerUsd?: number
  /** YYYY-MM-DD da compra; ausente quando a data não é conhecida. */
  date?: string
}

export type LbtcEntryPlan =
  | { avgPriceUsd?: number; purchase?: LbtcPurchase; depixSpent?: number }
  | { error: string }

/**
 * Planeja uma entrada de sats no L-BTC — criando ou aumentando, o mesmo
 * gesto. Compra vira registro (com data ou sem data, nunca hoje
 * inventado); transferência carrega o custo antigo; abertura é só o saldo
 * com o médio do campo; só corrigir não toca na média. DePix pago vira
 * custo real e débito no mesmo salvar.
 */
export function planLbtcEntry(input: LbtcEntryInput): LbtcEntryPlan {
  const { reason, entrySats, oldQuantityBtc, oldAvgUsd, fieldPriceUsd, depixPaid, depixBalance, fxBrlPerUsd, date } = input
  if (!Number.isInteger(entrySats) || entrySats <= 0) return { error: 'Quantidade inválida' }
  const newQty = oldQuantityBtc + entrySats / 1e8
  if (reason === 'manter') return { avgPriceUsd: oldAvgUsd > 0 ? oldAvgUsd : undefined }
  if (reason === 'abertura') {
    return { avgPriceUsd: Number.isFinite(fieldPriceUsd) && fieldPriceUsd > 0 ? fieldPriceUsd : undefined }
  }
  if (reason === 'transferencia') {
    if (!Number.isFinite(fieldPriceUsd) || fieldPriceUsd <= 0) {
      // No aumento, o custo antigo é obrigatório; na criação, sem ele o
      // médio fica sem valor, em vez de inventar preço.
      return oldQuantityBtc > 0 ? { error: 'Informe o custo antigo dessa parte' } : {}
    }
    return { avgPriceUsd: weightedAvgPrice(oldQuantityBtc, oldAvgUsd, newQty, fieldPriceUsd) }
  }
  // Compra nova.
  if (!Number.isFinite(depixPaid)) return { error: 'DePix pago inválido' }
  if (depixPaid > 0) {
    const real = realCostUsdPerBtc(depixPaid, entrySats, fxBrlPerUsd ?? Number.NaN)
    if (real === undefined) {
      return {
        error:
          fxBrlPerUsd === undefined
            ? 'Sem câmbio guardado para esse dia. Atualize os preços e tente de novo, ou apague o DePix pago para usar o mercado do dia.'
            : 'DePix pago inválido',
      }
    }
    if (depixBalance !== undefined && depixPaid > depixBalance) {
      return { error: `DePix pago maior que o saldo DePix (${fmtQty(depixBalance, 2)}).` }
    }
    return {
      avgPriceUsd: weightedAvgPrice(oldQuantityBtc, oldAvgUsd, newQty, real),
      purchase: lbtcPurchase(date, entrySats, real, depixPaid),
      depixSpent: depixPaid,
    }
  }
  if (!Number.isFinite(fieldPriceUsd) || fieldPriceUsd <= 0) return { error: 'Informe o preço dessa compra' }
  return {
    avgPriceUsd: weightedAvgPrice(oldQuantityBtc, oldAvgUsd, newQty, fieldPriceUsd),
    purchase: lbtcPurchase(date, entrySats, fieldPriceUsd),
  }
}

/**
 * Baixa o DePix gasto do primeiro ativo DePix, sem passar de zero. Sem
 * ativo DePix cadastrado, nada muda — o custo real ainda é calculado, só
 * o saldo não é baixado.
 */
export function debitDepix(assets: Asset[], spent: number): Asset[] {
  if (!(spent > 0)) return assets
  let done = false
  return assets.map((a) => {
    if (done || a.kind !== 'depix') return a
    done = true
    return { ...a, quantity: Math.max(0, a.quantity - spent) }
  })
}

/** Sats de um saldo guardado em BTC, sem poeira de ponto flutuante. */
const toSats = (btc: number) => Math.round(btc * 1e8)

/** Saldo em BTC depois de tirar sats, sem passar de zero. */
const minusSats = (btc: number, sats: number) => Math.max(0, toSats(btc) - sats) / 1e8

/** Sats que restaram de uma compra: o lote inteiro quando nunca houve saída. */
const remainingSatsOf = (p: LbtcPurchase) => p.remainingSats ?? p.sats

/** Um lote do L-BTC: uma compra que restou, ou o saldo de abertura. */
export interface LbtcLot {
  /** Sats que restaram deste lote. */
  sats: number
  /** Custo por BTC em USD; ausente quando o custo não é conhecido. */
  usdPerBtc?: number
  /** YYYY-MM-DD da compra; ausente é abertura ou sem data. */
  date?: string
  /** Saldo que já existia sem registro: o lote mais antigo. */
  opening: boolean
}

/**
 * Custo do saldo de abertura, por BTC em dólar: o que sobra do custo
 * total guardado depois de tirar o custo dos lotes registrados. A abertura
 * é o resíduo — saldo menos compras registradas — então o custo dela é
 * derivado, nunca inventado: compra velha lançada depois abate a abertura
 * e o custo dela continua o mesmo. Sem médio guardado ou com números que
 * não fecham, não há custo conhecido para a abertura.
 */
export function lbtcOpeningAvg(asset: Asset): number | undefined {
  const qtySats = toSats(asset.quantity)
  const covered = (asset.purchases ?? []).reduce((s, p) => s + remainingSatsOf(p), 0)
  const openingSats = qtySats - covered
  if (openingSats <= 0) return undefined
  const avg = asset.avgPriceUsd
  if (!avg || avg <= 0) return undefined
  const lotsCost = (asset.purchases ?? []).reduce((s, p) => s + (remainingSatsOf(p) / 1e8) * p.usdPerBtc, 0)
  const openingAvg = ((qtySats / 1e8) * avg - lotsCost) / (openingSats / 1e8)
  if (!Number.isFinite(openingAvg) || openingAvg <= 0) return undefined
  return openingAvg
}

/**
 * Lotes em ordem FIFO: a abertura primeiro, depois as compras por data —
 * a mais velha primeiro, mesmo lançada depois — e as sem data por último,
 * na ordem em que foram registradas. Só lotes com sats que restaram.
 */
export function lbtcLots(asset: Asset): LbtcLot[] {
  const qtySats = toSats(asset.quantity)
  const covered = (asset.purchases ?? []).reduce((s, p) => s + remainingSatsOf(p), 0)
  const openingSats = Math.max(0, qtySats - covered)
  const out: LbtcLot[] = []
  if (openingSats > 0) {
    const avg = lbtcOpeningAvg(asset)
    out.push({ sats: openingSats, ...(avg !== undefined ? { usdPerBtc: avg } : {}), opening: true })
  }
  const lots = (asset.purchases ?? [])
    .map((p, idx) => ({ sats: remainingSatsOf(p), usdPerBtc: p.usdPerBtc, date: p.date, idx }))
    .filter((l) => l.sats > 0)
    .sort((a, b) => (a.date ?? '9999-12-31').localeCompare(b.date ?? '9999-12-31') || a.idx - b.idx)
  for (const l of lots) out.push({ sats: l.sats, usdPerBtc: l.usdPerBtc, ...(l.date ? { date: l.date } : {}), opening: false })
  return out
}

/**
 * Custo dos primeiros sats que sairiam, por BTC em dólar: a abertura
 * primeiro, depois as compras mais velhas. Qualquer pedaço sem custo
 * conhecido derruba a conta inteira, em vez de inventar preço para ele.
 * Sair mais do que os lotes cobrem também é nada — a conta é do que
 * existe, não do que falta.
 */
export function lbtcOutflowCost(asset: Asset, satsOut: number): number | undefined {
  if (!Number.isInteger(satsOut) || satsOut <= 0) return undefined
  let left = satsOut
  let cost = 0
  for (const lot of lbtcLots(asset)) {
    if (left <= 0) break
    const take = Math.min(left, lot.sats)
    if (lot.usdPerBtc === undefined) return undefined
    cost += (take / 1e8) * lot.usdPerBtc
    left -= take
  }
  if (left > 0) return undefined
  return cost / (satsOut / 1e8)
}

/**
 * Custo médio ponderado do que restou das compras registradas, por BTC em
 * dólar. Sem compra registrada, nada: o médio informado à mão é outro caminho.
 */
export function lbtcWeightedAvgCost(purchases: LbtcPurchase[]): number | undefined {
  const sats = purchases.reduce((s, p) => s + remainingSatsOf(p), 0)
  if (sats <= 0) return undefined
  const cost = purchases.reduce((s, p) => s + (remainingSatsOf(p) / 1e8) * p.usdPerBtc, 0)
  return cost / (sats / 1e8)
}

/**
 * Aplica uma saída de sats no L-BTC: consome os lotes FIFO e devolve as
 * compras com o que restou de cada uma, o médio do que restou e o custo
 * do que saiu. O médio é o custo total que restou dividido pela
 * quantidade que restou — nunca a média de tudo que já passou. Sem
 * quantidade, sem médio; sem custo conhecido para o que restou, sem médio
 * honesto. Não mexe na quantidade: quem chama já baixou.
 */
export function applyLbtcOutflow(
  asset: Asset,
  satsOut: number,
): { purchases?: LbtcPurchase[]; avgPriceUsd?: number; consumedAvg?: number } {
  const qtySats = toSats(asset.quantity)
  if (!Number.isInteger(satsOut) || satsOut <= 0) {
    return { purchases: asset.purchases, avgPriceUsd: asset.avgPriceUsd }
  }
  const out = Math.min(satsOut, qtySats)
  const consumedAvg = lbtcOutflowCost(asset, out)
  // A abertura é consumida primeiro e some sozinha, porque ela é o
  // resíduo do saldo; só as compras registradas precisam de conta.
  const covered = (asset.purchases ?? []).reduce((s, p) => s + remainingSatsOf(p), 0)
  let left = Math.max(0, out - Math.max(0, qtySats - covered))
  const order = (asset.purchases ?? [])
    .map((p, idx) => ({ p, idx }))
    .filter(({ p }) => remainingSatsOf(p) > 0)
    .sort((a, b) => (a.p.date ?? '9999-12-31').localeCompare(b.p.date ?? '9999-12-31') || a.idx - b.idx)
  const purchases = (asset.purchases ?? []).map((p) => ({ ...p }))
  for (const { idx } of order) {
    if (left <= 0) break
    const take = Math.min(left, remainingSatsOf(purchases[idx]))
    const rest = remainingSatsOf(purchases[idx]) - take
    if (rest > 0) purchases[idx] = { ...purchases[idx], remainingSats: rest }
    else purchases[idx] = { ...purchases[idx], remainingSats: 0 }
    left -= take
  }
  const newQtySats = qtySats - out
  let avg: number | undefined
  if (newQtySats > 0) {
    const restSats = purchases.reduce((s, p) => s + remainingSatsOf(p), 0)
    const restCost = purchases.reduce((s, p) => s + (remainingSatsOf(p) / 1e8) * p.usdPerBtc, 0)
    const restOpeningSats = Math.max(0, newQtySats - restSats)
    if (restOpeningSats === 0) {
      // Tudo que restou tem lote com custo: a média é a dos lotes.
      avg = restSats > 0 ? restCost / (restSats / 1e8) : undefined
    } else if (asset.avgPriceUsd && consumedAvg !== undefined) {
      // Abertura restou: o custo que restou sai do médio guardado menos o que saiu.
      const restTotal = (qtySats / 1e8) * asset.avgPriceUsd - (out / 1e8) * consumedAvg
      avg = restTotal > 0 ? restTotal / (newQtySats / 1e8) : undefined
    }
  }
  return {
    purchases: purchases.length ? purchases : undefined,
    ...(avg !== undefined ? { avgPriceUsd: avg } : {}),
    ...(consumedAvg !== undefined ? { consumedAvg } : {}),
  }
}

/**
 * Salvar um L-BTC editado: só a diminuição mexe nos lotes. Aumentar e
 * criar já passam pelo plano da entrada; diminuir consome FIFO e o médio
 * passa a ser o custo do que restou. Médio editado à mão na mesma edição
 * vence — é correção, não conta — mas os lotes são consumidos do mesmo
 * jeito, para nunca somarem mais que o saldo.
 */
export function applyLbtcSave(oldAsset: Asset, newAsset: Asset): Asset {
  if (oldAsset.kind !== 'lbtc' || newAsset.kind !== 'lbtc') return newAsset
  const outSats = toSats(oldAsset.quantity) - toSats(newAsset.quantity)
  if (outSats <= 0) return newAsset
  const applied = applyLbtcOutflow(oldAsset, outSats)
  const manualAvg = newAsset.avgPriceUsd !== oldAsset.avgPriceUsd
  return { ...newAsset, purchases: applied.purchases, avgPriceUsd: manualAvg ? newAsset.avgPriceUsd : applied.avgPriceUsd }
}

/**
 * Custo a carregar para uma entrada on-chain vinda do Liquid: a média do
 * saldo L-BTC, que já inclui as compras registradas (e, sem médio
 * informado, a média do que restou das compras). Sem nenhum dos dois, não
 * há custo para carregar — e a marcação não acontece, em vez de inventar preço.
 */
export function carriedCostUsdPerBtc(lbtc: Asset): number | undefined {
  if ((lbtc.avgPriceUsd ?? 0) > 0) return lbtc.avgPriceUsd
  return lbtcWeightedAvgCost(lbtc.purchases ?? [])
}

/**
 * Sugestão, nunca automática: entrada com valor parecido com o saldo
 * L-BTC — até 5% abaixo, que é a folga da taxa de saída do Liquid. A
 * entrada tem de caber no saldo; transferência parcial não é sugerida,
 * mas pode ser marcada à mão.
 */
export function looksLikeLiquidTransfer(entrySats: number, lbtcSats: number): boolean {
  if (entrySats <= 0 || lbtcSats <= 0) return false
  return entrySats <= lbtcSats && entrySats >= lbtcSats * 0.95
}

export type LinkLiquidResult = { assets: Asset[] } | { error: string }

/**
 * Marca uma entrada on-chain como vinda do Liquid: baixa o L-BTC pelo
 * que saiu de lá, carrega o custo médio para a entrada, e a diferença
 * entre o que saiu e o que chegou fica registrada como taxa. Sem conta
 * dupla: depois de marcada, o L-BTC já baixou e só o on-chain conta.
 * Antes de marcar, o app não sabe que é transferência — a sugestão na
 * folha de L/P é o que chama para marcar, nunca uma baixa silenciosa.
 *
 * Se o que saiu for maior que o saldo L-BTC, recusa: partir a entrada
 * em "parte do Liquid, parte compra" seria adivinhar a origem do resto.
 */
export function linkLiquidTransfer(assets: Asset[], onchainId: string, txid: string, sentSats: number): LinkLiquidResult {
  const onchain = assets.find((a) => a.id === onchainId && a.kind === 'btc-onchain')
  if (!onchain) return { error: 'Ativo on-chain não encontrado' }
  const event = (onchain.txHistory?.events ?? []).find((e) => e.txid === txid)
  if (!event) return { error: 'Entrada não encontrada' }
  if (!event.confirmed || !isInflow(event)) return { error: 'Entrada não encontrada' }
  if ((onchain.liquidLinks ?? []).some((l) => l.txid === txid)) return { error: 'Entrada já marcada como vinda do Liquid' }
  if (!Number.isInteger(sentSats) || sentSats <= 0) return { error: 'Sats que saíram inválidos' }
  if (sentSats < event.netSats) return { error: 'Saiu menos do que chegou — confira os sats que saíram do Liquid' }
  const lbtc = assets.find((a) => a.kind === 'lbtc' && toSats(a.quantity) >= sentSats)
  if (!lbtc) return { error: 'Sats que saíram maiores que o saldo L-BTC' }
  // O que sai consome os lotes mais antigos primeiro: o custo carregado é
  // o custo dos sats que saíram, e o médio que fica é o custo do que restou.
  const applied = applyLbtcOutflow(lbtc, sentSats)
  const cost = applied.consumedAvg
  if (cost === undefined) return { error: 'O L-BTC não tem custo conhecido para carregar — registre compras ou informe o médio' }
  const link: LiquidLink = {
    txid,
    lbtcId: lbtc.id,
    sats: sentSats,
    feeSats: sentSats - event.netSats,
    usdPerBtc: cost,
    date: event.time !== undefined ? toLocalDate(new Date(event.time * 1000)) : toLocalDate(new Date()),
  }
  return {
    assets: assets.map((a) => {
      if (a.id === lbtc.id) {
        return { ...a, quantity: minusSats(a.quantity, sentSats), purchases: applied.purchases, avgPriceUsd: applied.avgPriceUsd }
      }
      if (a.id === onchain.id) return { ...a, liquidLinks: [...(a.liquidLinks ?? []), link].slice(-MAX_LIQUID_LINKS) }
      return a
    }),
  }
}

/**
 * Desfaz a marcação: o L-BTC volta pelo que tinha saído e a entrada volta
 * ao preço de mercado na entrada (ou à correção manual, se houver). Os
 * sats devolvidos entram no saldo de abertura, ao custo que foi carregado
 * no link — então o médio volta a ser o de antes da marcação. O registro
 * de compra não é tocado — ele continua lá, como estava.
 */
export function unlinkLiquidTransfer(assets: Asset[], onchainId: string, txid: string): Asset[] {
  const onchain = assets.find((a) => a.id === onchainId && a.kind === 'btc-onchain')
  const link = onchain?.liquidLinks?.find((l) => l.txid === txid)
  if (!onchain || !link) return assets
  // Devolve ao mesmo L-BTC de onde saiu; sem ele, ao primeiro que houver.
  const targetId = assets.some((x) => x.id === link.lbtcId && x.kind === 'lbtc')
    ? link.lbtcId
    : assets.find((x) => x.kind === 'lbtc')?.id
  return assets.map((a) => {
    if (a.id === onchain.id) {
      const rest = (a.liquidLinks ?? []).filter((l) => l.txid !== txid)
      return { ...a, liquidLinks: rest.length ? rest : undefined }
    }
    if (a.id === targetId) {
      const qtySats = toSats(a.quantity)
      const newQtySats = qtySats + link.sats
      // Custo total que restou, mais os sats devolvidos ao custo do link.
      // Sem médio guardado e sem abertura, o total é só o dos lotes.
      const lotsCost = (a.purchases ?? []).reduce((s, p) => s + (remainingSatsOf(p) / 1e8) * p.usdPerBtc, 0)
      const lotsSats = (a.purchases ?? []).reduce((s, p) => s + remainingSatsOf(p), 0)
      const openingSats = Math.max(0, qtySats - lotsSats)
      const oldTotal =
        a.avgPriceUsd !== undefined
          ? (qtySats / 1e8) * a.avgPriceUsd
          : openingSats === 0
            ? lotsCost
            : undefined
      const avg =
        oldTotal !== undefined && newQtySats > 0
          ? (oldTotal + (link.sats / 1e8) * link.usdPerBtc) / (newQtySats / 1e8)
          : undefined
      return { ...a, quantity: newQtySats / 1e8, avgPriceUsd: avg }
    }
    return a
  })
}
