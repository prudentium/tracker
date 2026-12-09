/**
 * L/P híbrido do BTC on-chain: quantidades e datas vêm da cadeia, o preço de
 * cada entrada é o BTC/BRL do dia (estimativa) ou a correção manual do preço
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
  /** Preço usado por BTC, em BRL; ausente = sem preço. */
  priceBrl?: number
  /** Veio da correção manual, não da série do dia. */
  corrected: boolean
}

export interface CostBasis {
  pricedSats: number
  unpricedSats: number
  costBrl: number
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
export function btcCostBasis(asset: Asset, btcBrl: [string, number][] = []): CostBasis | undefined {
  const events = (asset.txHistory?.events ?? [])
    .filter((e) => e.confirmed && e.time !== undefined)
    .sort((a, b) => (a.time ?? 0) - (b.time ?? 0) || (a.blockHeight ?? 0) - (b.blockHeight ?? 0) || a.txid.localeCompare(b.txid))
  if (!events.length) return undefined

  const corrections = new Map((asset.txPrices ?? []).map((c) => [c.txid, c.brl]))
  const receives: PricedReceive[] = []
  let pricedSats = 0
  let unpricedSats = 0
  let costBrl = 0
  let incomplete = false

  /** Tira sats das duas pilhas na proporção; `keepCost` é a taxa própria. */
  const outflow = (sats: number, keepCost: boolean) => {
    const total = pricedSats + unpricedSats
    if (sats > total) incomplete = true
    const removed = Math.min(Math.max(sats, 0), total)
    if (!total || !removed) return
    const pricedRemoved = (removed * pricedSats) / total
    if (!keepCost && pricedSats > 0) costBrl *= (pricedSats - pricedRemoved) / pricedSats
    pricedSats -= pricedRemoved
    unpricedSats -= removed - pricedRemoved
    if (pricedSats < 1e-6) {
      pricedSats = 0
      if (!keepCost) costBrl = 0
    }
    if (unpricedSats < 1e-6) unpricedSats = 0
  }

  for (const event of events) {
    if (isInflow(event)) {
      const date = toLocalDate(new Date((event.time ?? 0) * 1000))
      const corrected = corrections.get(event.txid)
      const priceBrl = corrected ?? priceOn(btcBrl, date)
      receives.push({ event, date, priceBrl, corrected: corrected !== undefined })
      if (priceBrl) {
        pricedSats += event.netSats
        costBrl += (event.netSats / 1e8) * priceBrl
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
    costBrl,
    receives,
    estimated: receives.some((r) => r.priceBrl && !r.corrected),
    incomplete,
  }
}
