import { toLocalDate } from './format'
import type { Asset } from './types'

export interface BtcPricePoint {
  /** YYYY-MM-DD local. */
  date: string
  /** BTC/USD do dia; `null` é buraco da série, nunca preço inventado. */
  price: number | null
  /** Sats que entraram on-chain no dia (0 sem entrada). */
  inSats: number
  /** Sats que saíram on-chain no dia, em número positivo (0 sem saída). */
  outSats: number
  /** Sats de compras manuais com data neste dia (0 sem compra). */
  manualInSats: number
  /** Origem das compras manuais do dia, ex. "L-BTC"; ausente sem compra. */
  manualLabel?: string
}

/**
 * O único gráfico da home: preço do BTC com os movimentos on-chain marcados.
 *
 * A linha é a série diária BTC/USD que já mora no cofre (a
 * completa da mempool reduzida a um ponto por dia, nenhuma consulta nova,
 * nada de intradiário); os marcadores vêm do histórico on-chain já em cache
 * e das compras manuais com data. O
 * casamento dia a dia acontece aqui, no aparelho, então nenhum servidor
 * fica sabendo em que dias as moedas chegaram. Responde a pergunta que
 * nenhum app genérico responde: comprei bem, ou comprei no topo?
 *
 * Honestidade, regra a regra:
 * - Um ponto por dia do calendário. Dia sem preço na série é `null` e a
 *   linha para ali (ver chart.ts); não se estica o preço de ontem. Só o
 *   vazio antes do primeiro dado é cortado, para série curta não virar um
 *   ponto perdido na borda.
 * - O preço atual já buscado entra no dia em que foi buscado, por cima do
 *   ponto diário desse dia: preço de hoje se foi buscado hoje, nunca um
 *   preço velho com cara de hoje.
 * - Entrada é recebimento externo ou mistura com líquido positivo; saída é
 *   envio ou mistura com líquido negativo. A
 *   cadeia não sabe se a saída foi venda, pagamento ou transferência
 *   própria, então ela ganha marca própria e discreta, nunca cara de
 *   compra. Transferência para si mesmo não marca nada: só a taxa saiu, e
 *   a lista de movimentos do detalhe já conta isso.
 * - Compra manual (L-BTC) com data marca o dia com o mesmo ponto claro da
 *   entrada on-chain; sem data, não marca — nunca um dia inventado. A
 *   abertura, sem data por definição, também não marca.
 * - Vários ativos on-chain e vários movimentos no mesmo dia somam por tipo,
 *   sem líquido que esconda uma entrada atrás de uma saída. Sem
 *   confirmação fica fora: pode sumir ou trocar de txid.
 * - Movimento em dia sem preço fica no ponto (o dedo lê os sats e a falta
 *   do preço), só não ganha marcador, porque não há linha onde pendurar.
 *
 * Menos de dois preços na janela, vazio: um ponto só não é linha, e a tela
 * mostra o estado curto em vez de gráfico inventado. Os registros diários do patrimônio continuam gravando
 * quietos para o Acúmulo; só perderam o gráfico da home, que com dois
 * registros desenhava uma rampa com cara de enriquecimento.
 */
export function btcPriceWindow(
  series: [string, number][] | undefined,
  assets: Asset[],
  days: number,
  current?: { usd: number; at: string },
  now = new Date(),
): BtcPricePoint[] {
  const prices = new Map((series ?? []).filter(([, v]) => Number.isFinite(v) && v > 0))
  if (current && Number.isFinite(current.usd) && current.usd > 0) {
    prices.set(toLocalDate(new Date(current.at)), current.usd)
  }

  const moves = new Map<string, { inSats: number; outSats: number }>()
  for (const asset of assets) {
    if (asset.kind !== 'btc-onchain') continue
    for (const e of asset.txHistory?.events ?? []) {
      if (!e.confirmed || e.time === undefined || e.kind === 'self' || e.netSats === 0) continue
      const date = toLocalDate(new Date(e.time * 1000))
      const day = moves.get(date) ?? { inSats: 0, outSats: 0 }
      if (e.netSats > 0) day.inSats += e.netSats
      else day.outSats += -e.netSats
      moves.set(date, day)
    }
  }

  // Compras manuais com data marcam o dia em que aconteceram; sem data
  // não há dia para marcar. Só os sats que entraram naquele dia — o que
  // restou do lote é conta de custo, não de calendário.
  const manual = new Map<string, { sats: number; labels: string[] }>()
  for (const asset of assets) {
    if (asset.kind !== 'lbtc') continue
    for (const p of asset.purchases ?? []) {
      if (!p.date || !(p.sats > 0)) continue
      const day = manual.get(p.date) ?? { sats: 0, labels: [] as string[] }
      day.sats += p.sats
      if (!day.labels.includes('L-BTC')) day.labels.push('L-BTC')
      manual.set(p.date, day)
    }
  }

  // `days` é o intervalo: 7 dias são o dia de uma semana atrás até hoje.
  const points: BtcPricePoint[] = []
  for (let i = days; i >= 0; i--) {
    const date = toLocalDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() - i))
    const m = manual.get(date)
    points.push({
      date,
      price: prices.get(date) ?? null,
      ...(moves.get(date) ?? { inSats: 0, outSats: 0 }),
      manualInSats: m?.sats ?? 0,
      manualLabel: m?.labels.join(' · '),
    })
  }
  if (points.filter((p) => p.price !== null).length < 2) return []
  const first = points.findIndex((p) => p.price !== null || p.inSats > 0 || p.outSats > 0 || p.manualInSats > 0)
  return points.slice(first)
}

/** Variação do primeiro preço da janela ao último; sem dois preços, nada. */
export function priceChange(points: BtcPricePoint[]): { last: number; pct: number } | undefined {
  const present = points.filter((p): p is BtcPricePoint & { price: number } => p.price !== null)
  if (present.length < 2) return undefined
  const first = present[0].price
  const last = present[present.length - 1].price
  return { last, pct: last / first - 1 }
}
