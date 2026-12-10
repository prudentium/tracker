import { describe, expect, it } from 'vitest'
import { btcPriceWindow, priceChange } from './timeline'
import type { Asset, BtcTxEvent } from './types'

// Valores e datas inventados.
const now = new Date(2026, 11, 9, 18, 0, 0)
const noon = (y: number, m: number, d: number) => Math.floor(new Date(y, m - 1, d, 12).getTime() / 1000)
const ev = (
  txid: string,
  time: number,
  netSats: number,
  kind: BtcTxEvent['kind'] = 'receive',
  confirmed = true,
): BtcTxEvent => ({
  txid: txid.repeat(64).slice(0, 64), kind, netSats, inSats: Math.max(netSats, 0), outSats: Math.max(-netSats, 0),
  feeSats: 0, confirmed, time: confirmed ? time : undefined, refs: ['0/0'],
})
const asset = (events: BtcTxEvent[], kind: Asset['kind'] = 'btc-onchain'): Asset => ({
  id: Math.random().toString(), kind, label: 'BTC', quantity: 0, avgPriceBrl: 0,
  txHistory: { source: 'x', counts: [], events },
})
const series: [string, number][] = [
  ['2026-11-09', 90_000],
  ['2026-12-01', 100_000],
  ['2026-12-03', 110_000],
  ['2026-12-09', 105_000],
]

describe('preço do BTC com movimentos marcados', () => {
  it('janela por período, buraco no seu lugar e vazio de antes cortado', () => {
    const week = btcPriceWindow(series, [], 7, undefined, now)
    // Série só tem preço no dia 3 e no 9 dentro da semana: começa no 3,
    // os dias sem preço continuam pontos nulos, nunca ponte.
    expect(week[0].date).toBe('2026-12-03')
    expect(week.at(-1)?.date).toBe('2026-12-09')
    expect(week.find((p) => p.date === '2026-12-05')?.price).toBeNull()
    expect(btcPriceWindow(series, [], 30, undefined, now)[0].date).toBe('2026-11-09')
    expect(btcPriceWindow(series, [], 365, undefined, now)[0].date).toBe('2026-11-09')
  })

  it('mesmo dia soma por tipo entre ativos; self, sem confirmação e manual fora', () => {
    const points = btcPriceWindow(series, [
      asset([
        ev('a', noon(2026, 12, 3), 10_000),
        ev('b', noon(2026, 12, 3), -2_000, 'send'),
        ev('c', noon(2026, 12, 3), -150, 'self'),
        ev('d', noon(2026, 12, 3), 999, 'receive', false),
      ]),
      asset([ev('e', noon(2026, 12, 3), 5_000, 'mixed'), ev('f', noon(2026, 12, 1), -1_000, 'mixed')]),
      asset([ev('g', noon(2026, 12, 3), 7777)], 'lbtc'),
    ], 30, undefined, now)
    // Entrada e saída no mesmo dia não viram líquido.
    expect(points.find((p) => p.date === '2026-12-03')).toMatchObject({ inSats: 15_000, outSats: 2_000 })
    expect(points.find((p) => p.date === '2026-12-01')).toMatchObject({ inSats: 0, outSats: 1_000 })
  })

  it('movimento em dia sem preço fica no ponto, sem preço inventado', () => {
    const points = btcPriceWindow(series, [asset([ev('a', noon(2026, 12, 5), 4_000)])], 30, undefined, now)
    expect(points.find((p) => p.date === '2026-12-05')).toEqual({
      date: '2026-12-05', price: null, inSats: 4_000, outSats: 0, manualInSats: 0,
    })
  })

  it('compra manual com data marca o dia com o mesmo ponto; sem data não marca', () => {
    const lbtc: Asset = {
      id: 'l', kind: 'lbtc', label: 'L-BTC', quantity: 0.02, avgPriceBrl: 0,
      purchases: [
        { date: '2026-12-03', sats: 12_000, usdPerBtc: 100_000, real: false },
        { date: '2026-12-03', sats: 3_000, depix: 300, usdPerBtc: 90_000, real: true },
        { sats: 50_000, usdPerBtc: 90_000, real: false },
      ],
    }
    const points = btcPriceWindow(series, [lbtc], 30, undefined, now)
    expect(points.find((p) => p.date === '2026-12-03')).toMatchObject({ manualInSats: 15_000, manualLabel: 'L-BTC' })
    // A compra sem data não inventa dia: nenhum outro ponto ganha marca manual.
    expect(points.filter((p) => p.manualInSats > 0).map((p) => p.date)).toEqual(['2026-12-03'])
    // Só compras manuais, sem on-chain: o dia continua no gráfico.
    expect(points.find((p) => p.date === '2026-12-03')).toMatchObject({ inSats: 0, outSats: 0 })
  })

  it('preço atual entra no dia em que foi buscado, por cima do diário', () => {
    const today = btcPriceWindow(series, [], 30, { usd: 108_000, at: new Date(2026, 11, 9, 9).toISOString() }, now)
    expect(today.at(-1)?.price).toBe(108_000)
    // Buscado ontem e série sem hoje: ontem ganha o preço, hoje continua buraco.
    const stale = btcPriceWindow(series.slice(0, 3), [], 30, { usd: 108_000, at: new Date(2026, 11, 8, 9).toISOString() }, now)
    expect(stale.find((p) => p.date === '2026-12-08')?.price).toBe(108_000)
    expect(stale.at(-1)?.price).toBeNull()
  })

  it('sem série ou com um preço só, vazio; variação é da janela', () => {
    expect(btcPriceWindow(undefined, [], 30, undefined, now)).toEqual([])
    expect(btcPriceWindow([['2026-12-09', 100_000]], [], 30, undefined, now)).toEqual([])
    expect(btcPriceWindow(series, [], 7, undefined, new Date(2027, 5, 1))).toEqual([])
    const points = btcPriceWindow(series, [], 30, undefined, now)
    expect(priceChange(points)?.last).toBe(105_000)
    expect(priceChange(points)?.pct).toBeCloseTo(105_000 / 90_000 - 1)
    expect(priceChange([])).toBeUndefined()
  })
})
