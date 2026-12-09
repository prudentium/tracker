import type { Asset } from './types'

export interface SatsPoint {
  /** Instante em ms. */
  t: number
  sats: number
  /** Variação do movimento; 0 nos pontos de abertura e de hoje. */
  delta: number
  kind?: 'receive' | 'send' | 'self' | 'mixed'
}

/**
 * Saldo confirmado exato do BTC on-chain ao longo do tempo, dos movimentos
 * já em cache (endereços derivados da origem pública no aparelho). Sem
 * estimativa: cada degrau é uma transação confirmada, taxa própria
 * inclusive. Sem confirmação fica fora, pode sumir ou trocar de txid.
 * Vários ativos on-chain somam numa linha só.
 */
export function btcSatsTimeline(assets: Asset[], now = Date.now()): SatsPoint[] {
  const events = assets
    .filter((a) => a.kind === 'btc-onchain')
    .flatMap((a) => a.txHistory?.events ?? [])
    .filter((e) => e.confirmed && e.time !== undefined)
    .sort((a, b) => (a.time ?? 0) - (b.time ?? 0) || (a.blockHeight ?? 0) - (b.blockHeight ?? 0) || a.txid.localeCompare(b.txid))
  if (!events.length) return []
  const points: SatsPoint[] = [{ t: (events[0].time ?? 0) * 1000, sats: 0, delta: 0 }]
  let sats = 0
  for (const e of events) {
    sats += e.netSats
    points.push({ t: (e.time ?? 0) * 1000, sats, delta: e.netSats, kind: e.kind })
  }
  if (now > (points.at(-1)?.t ?? 0)) points.push({ t: now, sats, delta: 0 })
  return points
}

/** Recorte por período mantendo o saldo de abertura, nunca recomeçando do zero. */
export function timelineRange(points: SatsPoint[], days?: number, now = Date.now()): SatsPoint[] {
  if (!days || !points.length) return points
  const from = now - days * 864e5
  if (points[0].t >= from) return points
  const opening = [...points].reverse().find((p) => p.t <= from)
  return [{ t: from, sats: opening?.sats ?? 0, delta: 0 }, ...points.filter((p) => p.t > from)]
}
