import { describe, expect, it } from 'vitest'
import { btcSatsTimeline, timelineRange } from './timeline'
import type { Asset, BtcTxEvent } from './types'

const ev = (txid: string, time: number, netSats: number, kind: BtcTxEvent['kind'] = 'receive', confirmed = true): BtcTxEvent => ({
  txid: txid.repeat(64).slice(0, 64), kind, netSats, inSats: Math.max(netSats, 0), outSats: Math.max(-netSats, 0),
  feeSats: 0, confirmed, time: confirmed ? time : undefined, refs: ['0/0'],
})
const asset = (events: BtcTxEvent[], kind: Asset['kind'] = 'btc-onchain'): Asset => ({
  id: Math.random().toString(), kind, label: 'BTC', quantity: 0, avgPriceBrl: 0,
  txHistory: { source: 'x', counts: [], events },
})

describe('linha exata de sats', () => {
  it('ordena, soma ativos, desconta taxa própria e ignora sem confirmação e outros tipos', () => {
    const p = btcSatsTimeline([
      asset([ev('b', 2000, -300, 'send'), ev('a', 1000, 1000), ev('c', 3000, 999, 'receive', false)]),
      asset([ev('d', 1500, 500), ev('e', 2500, -10, 'self')]),
      asset([ev('f', 1000, 7777)], 'lbtc'),
    ], 4_000_000)
    expect(p.map((x) => x.sats)).toEqual([0, 1000, 1500, 1200, 1190, 1190])
    expect(p.at(-1)?.t).toBe(4_000_000)
  })
  it('mesmo instante mantém cada movimento; sem histórico, vazio', () => {
    expect(btcSatsTimeline([asset([ev('a', 1000, 10), ev('b', 1000, 20)])], 1_000_000).map((x) => x.sats)).toEqual([0, 10, 30])
    expect(btcSatsTimeline([])).toEqual([])
  })
  it('período abre com o saldo que já existia', () => {
    const now = 100 * 864e5
    const p = btcSatsTimeline([asset([ev('a', 0, 1000), ev('b', 99 * 86400, 500)])], now)
    const r = timelineRange(p, 90, now)
    expect(r[0]).toEqual({ t: now - 90 * 864e5, sats: 1000, delta: 0 })
    expect(r.at(-1)?.sats).toBe(1500)
    expect(timelineRange(p, undefined, now)).toBe(p)
  })
})
