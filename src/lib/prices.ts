import type { PriceHistory, Prices } from './types'
import { toLocalDate } from './format'
import { isAbortError, sleep, withTimeout } from './net'

const CG = 'https://api.coingecko.com/api/v3'

export async function fetchPrices(signal?: AbortSignal): Promise<Prices> {
  const res = await fetch(`${CG}/simple/price?ids=bitcoin,usd-coin&vs_currencies=brl,usd`, {
    signal: withTimeout(signal, 15_000),
  })
  if (!res.ok) throw new Error(`CoinGecko respondeu ${res.status}`)
  const j = await res.json()
  if (!j.bitcoin?.brl || !j['usd-coin']?.brl) throw new Error('Resposta de preços inválida')
  return {
    btc: { brl: j.bitcoin.brl, usd: j.bitcoin.usd },
    usdc: { brl: j['usd-coin'].brl, usd: j['usd-coin'].usd },
    updatedAt: new Date().toISOString(),
  }
}

async function dailyBrl(id: string, days: number, signal?: AbortSignal): Promise<[string, number][]> {
  const res = await fetch(`${CG}/coins/${id}/market_chart?vs_currency=brl&days=${days}`, {
    signal: withTimeout(signal, 15_000),
  })
  if (!res.ok) throw new Error(`CoinGecko respondeu ${res.status}`)
  const j = (await res.json()) as { prices: [number, number][] }
  const byDay = new Map<string, number>()
  for (const [ts, price] of j.prices) byDay.set(toLocalDate(new Date(ts)), price)
  return [...byDay.entries()]
}

/**
 * Séries diárias amplas em BRL, numa consulta por moeda: BTC de 365 dias (o
 * teto da CoinGecko sem chave; o mempool.space não cota BRL) e USDC de 90.
 * Nunca se pergunta o preço de uma data específica, que entregaria os dias
 * de compra; o casamento é local. Pontos BTC já em cache são mantidos, então
 * a série só cresce com o tempo em vez de perder o passado a cada ano.
 */
export async function fetchHistory(signal?: AbortSignal, previous?: PriceHistory): Promise<PriceHistory> {
  // Sequencial e independente, nunca Promise.all: sem chave a CoinGecko
  // limita por IP e devolve 429 com facilidade, e antes uma falha do USDC
  // derrubava a série ampla do BTC junto, em silêncio. Era isso que deixava
  // o cache antigo de 90 dias vivo para sempre: entradas além de cerca de
  // três meses ficavam sem preço. BTC vem primeiro; USDC que falha mantém o
  // cache. Sem interval=daily: acima de 90 dias a fonte já devolve diário.
  const fresh = await dailyBrl('bitcoin', 365, signal)
  await sleep(1200, signal)
  const usdcBrl = await dailyBrl('usd-coin', 90, signal).catch((e) => {
    if (isAbortError(e)) throw e
    return previous?.usdcBrl ?? []
  })
  const byDay = new Map(previous?.btcBrl ?? [])
  for (const [day, price] of fresh) byDay.set(day, price)
  const btcBrl = [...byDay.entries()].sort((a, b) => a[0].localeCompare(b[0])).slice(-4000)
  return { fetchedAt: new Date().toISOString(), btcBrl, usdcBrl }
}
