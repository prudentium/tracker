import type { PriceHistory, Prices } from './types'
import { toLocalDate } from './format'
import { isAbortError, readJson, sleep, withTimeout } from './net'
import { isPositive, isRecord } from './validate'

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

/**
 * Séries diárias amplas, nas mesmas duas consultas de sempre: BTC/USD de 365
 * dias (o teto da CoinGecko sem chave) e USDC/BRL de 365 como câmbio, que é
 * o que dá preço ao DePix e converte correções antigas com data. Nunca se
 * pergunta o preço de uma data específica, que entregaria os dias de compra;
 * o casamento é local. Pontos já em cache são mantidos, então as séries só
 * crescem. A BTC/BRL legada fica preservada e sem uso: ponto além de 365 dias
 * não tem câmbio do dia, então não vira dólar inventado.
 *
 * Câmbio que falha ou vem quebrado não derruba a série do BTC que acabou de
 * chegar nem apaga o câmbio em cache: volta junto, como erro dito.
 */
export async function fetchHistory(
  signal?: AbortSignal,
  previous?: PriceHistory,
): Promise<{ history: PriceHistory; fxError?: string }> {
  // Sequencial e independente, nunca Promise.all: sem chave a CoinGecko
  // limita por IP e devolve 429 com facilidade, e antes uma falha do USDC
  // derrubava a série ampla do BTC junto, em silêncio. BTC vem primeiro;
  // câmbio que falha mantém o cache.
  const merge = (old: [string, number][] = [], fresh: [string, number][]) => {
    const byDay = new Map(old)
    for (const [day, price] of fresh) byDay.set(day, price)
    return [...byDay.entries()].sort((a, b) => a[0].localeCompare(b[0])).slice(-4000)
  }
  const btcUsd = merge(previous?.btcUsd, await daily('bitcoin', 'usd', 365, signal))
  await sleep(1200, signal)
  let fxError: string | undefined
  const fx = await daily('usd-coin', 'brl', 365, signal).catch((e: Error) => {
    if (isAbortError(e)) throw e
    fxError = e.message
    return [] as [string, number][]
  })
  return {
    history: {
      // Câmbio falhou: o carimbo não diz "buscado hoje", senão a próxima
      // atualização do dia nem tenta de novo.
      fetchedAt: fxError ? (previous?.fetchedAt ?? new Date(0).toISOString()) : new Date().toISOString(),
      btcBrl: previous?.btcBrl ?? [],
      btcUsd,
      usdcBrl: merge(previous?.usdcBrl, fx),
    },
    fxError,
  }
}
