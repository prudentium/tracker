import type { Asset, BtcMarketPoint, PriceHistory, Prices } from './types'
import { toLocalDate } from './format'
import { isAbortError, readJson, sleep, withTimeout } from './net'
import { isInflow } from './pl'
import { isInt, isPositive, isRecord } from './validate'

const CG = 'https://api.coingecko.com/api/v3'
// Os mesmos tetos do cofre: preço que a abertura recusaria nem entra.
const MAX_PRICE = 1e12
const MAX_POINTS = 20_000
const INVALID = 'Resposta de preços inválida'
const TOO_LARGE = 'CoinGecko devolveu uma resposta grande demais'

async function coinGecko(path: string, maxBytes: number, signal?: AbortSignal): Promise<unknown> {
  const res = await fetch(`${CG}${path}`, { signal: withTimeout(signal, 15_000) })
  if (!res.ok) throw new Error(`CoinGecko respondeu ${res.status}`)
  return readJson(res, maxBytes, TOO_LARGE, INVALID)
}

/**
 * Preço de agora continua na CoinGecko, numa consulta só: a mempool não tem
 * real, e o DePix sai do par BTC/USD ÷ BTC/BRL da mesma resposta. Trocar só
 * o BTC de agora somaria uma consulta e um modo de falha, e misturaria fontes
 * dentro do câmbio; a diferença de centavos entre agora e a última hora da
 * série não paga isso.
 */
export async function fetchPrices(signal?: AbortSignal): Promise<Prices> {
  const j = await coinGecko('/simple/price?ids=bitcoin,usd-coin&vs_currencies=brl,usd', 64_000, signal)
  const pair = (x: unknown) =>
    isRecord(x) && isPositive(x.brl, MAX_PRICE) && isPositive(x.usd, MAX_PRICE)
      ? { brl: x.brl, usd: x.usd }
      : undefined
  const btc = isRecord(j) ? pair(j.bitcoin) : undefined
  const usdc = isRecord(j) ? pair(j['usd-coin']) : undefined
  // As quatro cotações, não só as em real: USD faltando virava NaN no registro do dia.
  if (!btc || !usdc) throw new Error(INVALID)
  return { btc, usdc, updatedAt: new Date().toISOString() }
}

async function daily(id: string, currency: string, days: number, signal?: AbortSignal): Promise<[string, number][]> {
  const j = await coinGecko(`/coins/${id}/market_chart?vs_currency=${currency}&days=${days}`, 2_000_000, signal)
  if (!isRecord(j) || !Array.isArray(j.prices) || !j.prices.length) throw new Error(INVALID)
  if (j.prices.length > MAX_POINTS) throw new Error(TOO_LARGE)
  // Hora de verdade, do Bitcoin em diante e sem vir do futuro além de fuso e relógio.
  const latest = Date.now() + 2 * 86_400_000
  const byDay = new Map<string, number>()
  for (const point of j.prices) {
    if (!Array.isArray(point) || point.length !== 2) throw new Error(INVALID)
    const [ts, price] = point
    if (typeof ts !== 'number' || !Number.isFinite(ts) || ts < Date.UTC(2009, 0, 1) || ts > latest) throw new Error(INVALID)
    if (!isPositive(price, MAX_PRICE)) throw new Error(INVALID)
    byDay.set(toLocalDate(new Date(ts)), price)
  }
  return [...byDay.entries()]
}

const MEMPOOL_TOO_LARGE = 'mempool.space devolveu uma série de preços grande demais'

/**
 * A série completa BTC/USD da mempool, numa consulta genérica: só a moeda,
 * nunca timestamp nem data de compra, que ao mesmo servidor que viu os
 * endereços entregaria o jogo. Medido em 2026-12-10: 35.694 pontos de
 * 2010-07-19 até a hora da busca, semanal até fevereiro de 2022, diária até
 * o fim de 2022 e de hora em hora depois; 1,15 MB de JSON, uns 212 kB no fio
 * com gzip, CORS liberado e ordem do mais novo para o mais velho. Os tetos
 * têm folga para anos de pontos de hora, e bater neles é erro dito. Limite
 * do servidor (429) para na hora, sem insistir nem trocar de fonte.
 */
async function mempoolBtc(signal?: AbortSignal): Promise<BtcMarketPoint[]> {
  const res = await fetch('https://mempool.space/api/v1/historical-price?currency=USD', {
    signal: withTimeout(signal, 30_000),
  })
  if (res.status === 429) throw new Error('mempool.space limitou os preços por agora (429)')
  if (!res.ok) throw new Error(`mempool.space respondeu ${res.status}`)
  const j = await readJson(res, 4_000_000, MEMPOOL_TOO_LARGE, INVALID)
  if (!isRecord(j) || !Array.isArray(j.prices) || !j.prices.length) throw new Error(INVALID)
  if (j.prices.length > 150_000) throw new Error(MEMPOOL_TOO_LARGE)
  const latest = Math.floor(Date.now() / 1000) + 2 * 86_400
  const points: BtcMarketPoint[] = []
  for (const point of j.prices) {
    if (!isRecord(point) || !isInt(point.time, latest) || point.time < Date.UTC(2009, 0, 1) / 1000) throw new Error(INVALID)
    if (!isPositive(point.USD, MAX_PRICE)) throw new Error(INVALID)
    points.push({ time: point.time, usd: point.USD })
  }
  points.sort((a, b) => a.time - b.time)
  if (points.some((p, i) => i > 0 && p.time === points[i - 1].time)) throw new Error(INVALID)
  return points
}

/** Um ponto por dia local, o último do dia: é o que fica no cofre. */
function dailyBtc(points: BtcMarketPoint[]): [string, number][] {
  const byDay = new Map<string, number>()
  for (const p of points) byDay.set(toLocalDate(new Date(p.time * 1000)), p.usd)
  const out = [...byDay.entries()].sort((a, b) => a[0].localeCompare(b[0]))
  if (out.length > 10_000) throw new Error(MEMPOOL_TOO_LARGE)
  return out
}

/**
 * Quando a série completa vale outra busca. Cofre antigo, sem carimbo da
 * mempool, busca já. Depois, no máximo uma vez por semana para o gráfico não
 * acumular buraco — ou antes, se apareceu entrada confirmada dentro da série
 * ainda sem o ponto da hora casado (carteira nova, entrada nova, histórico
 * refeito), com um dia de respiro desde a última busca. No meio-tempo a
 * entrada recente usa a diária guardada e o preço de agora, então série
 * velha não vira "sem preço" nem download a cada abertura.
 */
export function btcHistoryDue(history: PriceHistory | undefined, assets: Asset[], now = Date.now()): boolean {
  if (!history?.btcFetchedAt || !history.btcUsd.length) return true
  const age = now - Date.parse(history.btcFetchedAt)
  if (!Number.isFinite(age) || age < 0 || age >= 7 * 86_400_000) return true
  if (age < 86_400_000) return false
  const first = history.btcUsd.map((p) => p[0]).sort()[0]
  return assets.some(
    (a) =>
      a.kind === 'btc-onchain' &&
      (a.txHistory?.events ?? []).some(
        (e) =>
          e.confirmed &&
          e.time !== undefined &&
          e.marketUsd === undefined &&
          isInflow(e) &&
          toLocalDate(new Date(e.time * 1000)) >= first,
      ),
  )
}

/**
 * O preço de agora, quando é de hoje, entra na diária guardada: o dia aberto
 * não vira buraco até a próxima busca completa, que substitui a série
 * inteira pela da mempool. Preço velho em cache nunca ganha data nova.
 */
export function withCurrentBtcPrice(history: PriceHistory, prices: Prices | undefined, today = toLocalDate(new Date())): PriceHistory {
  if (!prices || toLocalDate(new Date(prices.updatedAt)) !== today) return history
  const byDay = new Map(history.btcUsd)
  byDay.set(today, prices.btc.usd)
  return { ...history, btcUsd: [...byDay.entries()].sort((a, b) => a[0].localeCompare(b[0])) }
}

export interface HistoryFetch {
  history: PriceHistory
  /** Série crua completa, só quando veio nesta rodada, para casar entradas. */
  btcPoints?: BtcMarketPoint[]
  btcError?: string
  fxError?: string
}

/**
 * Histórico de preços sem consulta por data: BTC/USD completo da mempool,
 * quando devido, e câmbio USDC/BRL de 365 dias da CoinGecko, que é o que dá
 * preço ao DePix e converte correções antigas com data. Pontos de câmbio em
 * cache são mantidos, então ele só cresce. A BTC/BRL legada fica preservada
 * e sem uso.
 *
 * Cada metade falha sozinha: série que falha ou vem quebrada mantém o cache
 * bom e volta como erro dito, sem carimbo novo fingindo busca feita. Série
 * completa que encolheu em relação à guardada também é recusada, para uma
 * mudança do servidor não apagar o passado em silêncio.
 */
export async function fetchHistory(
  signal?: AbortSignal,
  previous?: PriceHistory,
  want: { btc: boolean; fx: boolean } = { btc: true, fx: true },
): Promise<HistoryFetch> {
  let btcUsd = previous?.btcUsd ?? []
  let btcFetchedAt = previous?.btcFetchedAt
  let btcPoints: BtcMarketPoint[] | undefined
  let btcError: string | undefined
  if (want.btc) {
    try {
      const points = await mempoolBtc(signal)
      const reduced = dailyBtc(points)
      if (previous?.btcFetchedAt && btcUsd.length && reduced[0][0] > btcUsd[0][0]) throw new Error(INVALID)
      btcPoints = points
      btcUsd = reduced
      btcFetchedAt = new Date().toISOString()
    } catch (e) {
      if (isAbortError(e)) throw e
      btcError = e instanceof Error ? e.message : INVALID
    }
  }

  let usdcBrl = previous?.usdcBrl ?? []
  let fetchedAt = previous?.fetchedAt ?? new Date(0).toISOString()
  let fxError: string | undefined
  if (want.fx) {
    // Respiro antes da CoinGecko sem chave, que limita por IP e já deu 429
    // aqui: o preço de agora desta mesma rodada veio dela.
    await sleep(1200, signal)
    try {
      const byDay = new Map(usdcBrl)
      for (const [day, price] of await daily('usd-coin', 'brl', 365, signal)) byDay.set(day, price)
      usdcBrl = [...byDay.entries()].sort((a, b) => a[0].localeCompare(b[0])).slice(-4000)
      fetchedAt = new Date().toISOString()
    } catch (e) {
      if (isAbortError(e)) throw e
      fxError = e instanceof Error ? e.message : INVALID
    }
  }
  return {
    history: { fetchedAt, btcFetchedAt, btcBrl: previous?.btcBrl ?? [], btcUsd, usdcBrl },
    btcPoints,
    btcError,
    fxError,
  }
}
