import type { PriceHistory, Prices } from './types'
import { toLocalDate } from './format'

const CG = 'https://api.coingecko.com/api/v3'

export async function fetchPrices(): Promise<Prices> {
  const res = await fetch(`${CG}/simple/price?ids=bitcoin,usd-coin&vs_currencies=brl,usd`, {
    signal: AbortSignal.timeout(15_000),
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

async function dailyBrl(id: string): Promise<[string, number][]> {
  const res = await fetch(`${CG}/coins/${id}/market_chart?vs_currency=brl&days=90&interval=daily`, {
    signal: AbortSignal.timeout(15_000),
  })
  if (!res.ok) throw new Error(`CoinGecko respondeu ${res.status}`)
  const j = (await res.json()) as { prices: [number, number][] }
  const byDay = new Map<string, number>()
  for (const [ts, price] of j.prices) byDay.set(toLocalDate(new Date(ts)), price)
  return [...byDay.entries()]
}

/** Histórico de 90 dias (BRL) para estimar o patrimônio nos dias sem registro. */
export async function fetchHistory(): Promise<PriceHistory> {
  const [btcBrl, usdcBrl] = await Promise.all([dailyBrl('bitcoin'), dailyBrl('usd-coin')])
  return { fetchedAt: new Date().toISOString(), btcBrl, usdcBrl }
}
