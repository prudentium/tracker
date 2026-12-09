import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { breakdown, buildSeries, monthlyGains, totals, unitPrice, valueAsset } from './portfolio'
import type { Asset, Prices, VaultData } from './types'

const prices: Prices = {
  btc: { brl: 500_000, usd: 100_000 },
  usdc: { brl: 5, usd: 1 },
  updatedAt: '2026-12-09T12:00:00.000Z',
}

const asset = (partial: Partial<Asset>): Asset => ({
  id: 'a',
  kind: 'btc-onchain',
  label: 'teste',
  quantity: 0,
  avgPriceBrl: 0,
  ...partial,
})

describe('portfolio: valuation', () => {
  it('valoriza BTC, custo e L/P', () => {
    const v = valueAsset(asset({ quantity: 0.5, avgPriceBrl: 400_000 }), prices)
    expect(v.valueBrl).toBe(250_000)
    expect(v.valueUsd).toBe(50_000)
    expect(v.sats).toBe(50_000_000)
    expect(v.costBrl).toBe(200_000)
    expect(v.pnlBrl).toBe(50_000)
    expect(v.pnlPct).toBeCloseTo(0.25)
  })

  it('sem preços não inventa valor nem sats', () => {
    const v = valueAsset(asset({ quantity: 1, avgPriceBrl: 400_000 }))
    expect(v.valueBrl).toBe(0)
    expect(v.sats).toBe(0)
  })

  it('DePix vale R$ 1 e converte o dólar pela cotação do BTC', () => {
    expect(unitPrice('depix', prices)).toEqual({ brl: 1, usd: 0.2 })
    expect(unitPrice('lightning', prices)).toEqual(prices.btc)
    expect(unitPrice('usdc-base', prices)).toEqual(prices.usdc)
  })

  it('L/P total só compara ativos com preço médio e cotação', () => {
    const vals = [
      valueAsset(asset({ id: '1', quantity: 0.5, avgPriceBrl: 400_000 }), prices),
      valueAsset(asset({ id: '2', kind: 'usdc-base', quantity: 1000 }), prices),
    ]
    const t = totals(vals)
    expect(t.brl).toBe(255_000)
    expect(t.cost).toBe(200_000)
    expect(t.pnl).toBe(50_000)
    expect(t.partial).toBe(true)
  })

  it('sem cotação, total não mostra perda de 100%', () => {
    const t = totals([valueAsset(asset({ quantity: 1, avgPriceBrl: 400_000 }))])
    expect(t.cost).toBe(0)
    expect(t.pnl).toBe(0)
    expect(t.pnlPct).toBeNaN()
  })

  it('breakdown separa bitcoin de dólar/real e respeita inEquivalent', () => {
    const vals = [
      valueAsset(asset({ id: '1', quantity: 0.5 }), prices),
      valueAsset(asset({ id: '2', kind: 'lightning', quantity: 0.1 }), prices),
      valueAsset(asset({ id: '3', kind: 'usdc-base', quantity: 1000 }), prices),
      valueAsset(asset({ id: '4', kind: 'depix', quantity: 5000, inEquivalent: false }), prices),
    ]
    const b = breakdown(vals)
    expect(b.btc.sats).toBe(60_000_000)
    expect(b.fiat.brl).toBe(10_000)
    // 60M sats de BTC + 1M sats equivalentes do USDC; DePix fora.
    expect(b.equivalentSats).toBe(61_000_000)
  })
})

describe('portfolio: série e ganhos', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 11, 9, 12, 0, 0))
  })
  afterEach(() => vi.useRealTimers())

  const vault = (partial: Partial<VaultData>): VaultData => ({
    version: 1,
    assets: [],
    snapshots: [],
    settings: { hideBalances: false },
    ...partial,
  })

  it('snapshot vence a estimativa do mesmo dia', () => {
    const points = buildSeries(
      vault({
        assets: [asset({ quantity: 1 })],
        snapshots: [{ date: '2026-12-08', brl: 123, usd: 0, sats: 0 }],
        history: {
          fetchedAt: '2026-12-09T12:00:00.000Z',
          btcBrl: [
            ['2026-12-08', 500_000],
            ['2026-12-09', 510_000],
          ],
          usdcBrl: [
            ['2026-12-08', 5],
            ['2026-12-09', 5],
          ],
        },
      }),
    )
    expect(points).toEqual([
      { date: '2026-12-08', brl: 123, estimated: false },
      { date: '2026-12-09', brl: 510_000, estimated: true },
    ])
  })

  it('estimativa soma BTC, USDC e DePix', () => {
    const points = buildSeries(
      vault({
        assets: [
          asset({ id: '1', quantity: 0.5 }),
          asset({ id: '2', kind: 'usdc-base', quantity: 1000 }),
          asset({ id: '3', kind: 'depix', quantity: 2000 }),
        ],
        history: {
          fetchedAt: '2026-12-09T12:00:00.000Z',
          btcBrl: [['2026-12-09', 500_000]],
          usdcBrl: [['2026-12-09', 5]],
        },
      }),
    )
    expect(points).toEqual([{ date: '2026-12-09', brl: 257_000, estimated: true }])
  })

  it('fora da janela de 90 dias não entra', () => {
    const points = buildSeries(
      vault({ snapshots: [{ date: '2026-01-01', brl: 1, usd: 0, sats: 0 }] }),
    )
    expect(points).toEqual([])
  })

  it('ganhos mensais comparam o fim de cada mês', () => {
    const gains = monthlyGains([
      { date: '2026-10-05', brl: 0, usd: 0, sats: 0, btcSats: 1000 },
      { date: '2026-10-31', brl: 0, usd: 0, sats: 0, btcSats: 1500 },
      { date: '2026-11-30', brl: 0, usd: 0, sats: 0, btcSats: 1400 },
      { date: '2026-12-01', brl: 0, usd: 0, sats: 0 },
    ])
    expect(gains).toEqual([
      { month: '2026-10', sats: 500 },
      { month: '2026-11', sats: -100 },
    ])
  })
})
