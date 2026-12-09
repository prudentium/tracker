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

async function daily(id: string, currency: string, days: number, signal?: AbortSignal): Promise<[string, number][]> {
  const res = await fetch(`${CG}/coins/${id}/market_chart?vs_currency=${currency}&days=${days}`, {
    signal: withTimeout(signal, 15_000),
  })
  if (!res.ok) throw new Error(`CoinGecko respondeu ${res.status}`)
  const j = (await res.json()) as { prices: [number, number][] }
  const byDay = new Map<string, number>()
  for (const [ts, price] of j.prices) byDay.set(toLocalDate(new Date(ts)), price)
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
 */
export async function fetchHistory(signal?: AbortSignal, previous?: PriceHistory): Promise<PriceHistory> {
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
  const fx = await daily('usd-coin', 'brl', 365, signal).catch((e) => {
    if (isAbortError(e)) throw e
    return [] as [string, number][]
  })
  return {
    fetchedAt: new Date().toISOString(),
    btcBrl: previous?.btcBrl ?? [],
    btcUsd,
    usdcBrl: merge(previous?.usdcBrl, fx),
  }
}
