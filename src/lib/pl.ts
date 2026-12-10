/**
 * L/P híbrido do BTC on-chain: quantidades e datas vêm da cadeia, o preço de
 * cada entrada é o BTC/USD do dia (estimativa) ou a correção manual do preço
 * pago. Nada aqui vai para a rede: a série de preços é ampla e o casamento
 * de datas acontece no aparelho, então nenhum servidor fica sabendo em que
 * dias as moedas chegaram.
 *
 * Custo médio, com duas pilhas: sats com preço e sats sem preço. Entrada sem
 * preço (mais antiga que a série gratuita, por exemplo) fica fora do L/P,
 * nunca vira lucro de custo zero. Saída reduz as duas pilhas na proporção e
 * o custo junto; taxa de transferência própria reduz a quantidade e mantém
 * o custo. Não há L/P realizado: a cadeia não sabe se a saída foi venda,
 * pagamento ou transferência para outra carteira própria, e inventar o
 * valor recebido seria mentira. Também não é ferramenta de imposto.
 */
import { toLocalDate } from './format'
import type { Asset, BtcTxEvent } from './types'

export interface PricedReceive {
  event: BtcTxEvent
  /** YYYY-MM-DD local do bloco. */
  date: string
  /** Preço usado por BTC, em USD; ausente = sem preço. */
  priceUsd?: number
  /** Veio da correção manual, não da série do dia. */
  corrected: boolean
}

export interface CostBasis {
  pricedSats: number
  unpricedSats: number
  costUsd: number
  receives: PricedReceive[]
  /** Alguma entrada com preço ainda usa a estimativa do dia. */
  estimated: boolean
  /** Saída maior que o saldo conhecido: histórico truncado ou incompleto. */
  incomplete: boolean
}

/**
 * Preço do dia na série local. Aceita o ponto mais recente até 3 dias antes
 * (fim de semana da fonte, entrada de hoje com série de ontem); antes do
 * começo da série não há preço, em vez de esticar o primeiro ponto.
 */
export function priceOn(series: [string, number][], date: string): number | undefined {
  let best: [string, number] | undefined
  for (const p of series) if (p[0] <= date && (!best || p[0] > best[0])) best = p
  if (!best) return undefined
  const days = (Date.parse(date) - Date.parse(best[0])) / 864e5
  return days <= 3 ? best[1] : undefined
}

/** Entrada de moedas: recebimento externo, ou mistura com líquido positivo. */
export const isInflow = (e: BtcTxEvent) => (e.kind === 'receive' || e.kind === 'mixed') && e.netSats > 0

/**
 * Custo do ativo a partir do histórico em cache, ou nada sem histórico
 * confirmado. Sem confirmação fica fora: pode sumir ou trocar de txid.
 */
export function btcCostBasis(asset: Asset, btcUsd: [string, number][] = [], usdcBrl: [string, number][] = []): CostBasis | undefined {
  const events = (asset.txHistory?.events ?? [])
    .filter((e) => e.confirmed && e.time !== undefined)
    .sort((a, b) => (a.time ?? 0) - (b.time ?? 0) || (a.blockHeight ?? 0) - (b.blockHeight ?? 0) || a.txid.localeCompare(b.txid))
  if (!events.length) return undefined

  const corrections = new Map((asset.txPrices ?? []).map((c) => [c.txid, c]))
  const receives: PricedReceive[] = []
  let pricedSats = 0
  let unpricedSats = 0
  let costUsd = 0
  let incomplete = false

  /** Tira sats das duas pilhas na proporção; `keepCost` é a taxa própria. */
  const outflow = (sats: number, keepCost: boolean) => {
    const total = pricedSats + unpricedSats
    if (sats > total) incomplete = true
    const removed = Math.min(Math.max(sats, 0), total)
    if (!total || !removed) return
    const pricedRemoved = (removed * pricedSats) / total
    if (!keepCost && pricedSats > 0) costUsd *= (pricedSats - pricedRemoved) / pricedSats
    pricedSats -= pricedRemoved
    unpricedSats -= removed - pricedRemoved
    if (pricedSats < 1e-6) {
      pricedSats = 0
      if (!keepCost) costUsd = 0
    }
    if (unpricedSats < 1e-6) unpricedSats = 0
  }

  for (const event of events) {
    if (isInflow(event)) {
      const date = toLocalDate(new Date((event.time ?? 0) * 1000))
      const c = corrections.get(event.txid)
      // Correção antiga em real tem a data do bloco: converte pelo câmbio
      // daquele dia, se a série cobre. Sem câmbio, não inventa.
      const fx = priceOn(usdcBrl, date)
      const corrected = c?.usd ?? (c?.brl && fx ? c.brl / fx : undefined)
      // Correção que não converte não é substituída por estimativa em silêncio.
      const priceUsd = corrected ?? (c ? undefined : priceOn(btcUsd, date))
      receives.push({ event, date, priceUsd, corrected: corrected !== undefined })
      if (priceUsd) {
        pricedSats += event.netSats
        costUsd += (event.netSats / 1e8) * priceUsd
      } else {
        unpricedSats += event.netSats
      }
    } else if (event.kind === 'self') {
      outflow(-event.netSats, true)
    } else if (event.netSats < 0) {
      // Envio (troco já descontado) ou mistura com líquido negativo.
      outflow(-event.netSats, false)
    }
  }

  return {
    pricedSats,
    unpricedSats,
    costUsd,
    receives,
    estimated: receives.some((r) => r.priceUsd && !r.corrected),
    incomplete,
  }
}

/**
 * Grava o dólar ao lado da correção antiga em real, pelo câmbio do dia do
 * bloco. O original nunca é apagado; correção sem câmbio na série fica
 * legada, como está.
 */
export function migrateTxPrices(asset: Asset, usdcBrl: [string, number][] = []): Asset {
  if (!asset.txPrices?.length || !usdcBrl.length) return asset
  const dates = new Map(
    (asset.txHistory?.events ?? [])
      .filter((e) => e.time !== undefined)
      .map((e) => [e.txid, toLocalDate(new Date((e.time ?? 0) * 1000))]),
  )
  let changed = false
  const txPrices = asset.txPrices.map((c) => {
    const date = dates.get(c.txid)
    const fx = date ? priceOn(usdcBrl, date) : undefined
    if (c.usd !== undefined || !c.brl || !fx) return c
    changed = true
    return { ...c, usd: c.brl / fx }
  })
  return changed ? { ...asset, txPrices } : asset
}

/**
 * Média ponderada quando a quantidade manual aumenta: o custo antigo fica,
 * só a diferença ganha o preço informado (compra nova ou custo antigo de
 * uma transferência própria). Diminuir não muda a média, como manda o
 * custo médio. Sem quantidade antiga, a média é o preço da diferença.
 */
export function weightedAvgPrice(oldQty: number, oldAvg: number, newQty: number, diffPrice: number): number {
  if (newQty <= oldQty) return oldAvg
  if (oldQty <= 0) return diffPrice
  return (oldQty * oldAvg + (newQty - oldQty) * diffPrice) / newQty
}

/** Preço do BTC em dólar no dia escolhido, ou por que não há. */
export type BtcDayPrice = { usd: number; date: string } | { error: 'invalida' | 'futura' | 'sem-preco' }

/**
 * O dia da compra a pessoa acha no app da carteira; o preço do BTC em dólar
 * naquele dia, não — ainda mais tendo comprado em real. O preço sai da série
 * ampla BTC/USD já guardada no aparelho, casada aqui dentro: nenhuma consulta
 * por data, nenhum servidor fica sabendo o dia. Mesma regra do resto do L/P:
 * ponto mais recente até 3 dias antes, com a data dele devolvida para a tela
 * dizer qual preço usou. Fora da série (cerca de um ano), em buraco maior ou
 * em dia futuro, não inventa preço: o campo manual continua lá. É o preço do
 * dia, não o da hora exata, por isso quem chama deixa o número editável.
 */
export function btcPriceOn(btcUsd: [string, number][] = [], date: string, today = toLocalDate(new Date())): BtcDayPrice {
  const parsed = new Date(`${date}T00:00:00Z`)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
    return { error: 'invalida' }
  }
  if (date > today) return { error: 'futura' }
  let best: [string, number] | undefined
  for (const p of btcUsd) if (p[0] <= date && p[1] > 0 && (!best || p[0] > best[0])) best = p
  if (!best || (Date.parse(date) - Date.parse(best[0])) / 864e5 > 3) return { error: 'sem-preco' }
  return { usd: best[1], date: best[0] }
}
