import { describe, expect, it } from 'vitest'
import { btcCostBasis, depixCostOn, migrateTxPrices, priceOn, weightedAvgPrice } from './pl'
import { totals, valueAsset } from './portfolio'
import type { Asset, BtcTxEvent, Prices } from './types'
import { normalize } from './vault'

const txid = (n: number) => n.toString(16).padStart(64, '0')
const noon = (day: string) => Math.floor(new Date(`${day}T12:00:00`).getTime() / 1000)

const ev = (n: number, kind: BtcTxEvent['kind'], netSats: number, day = '2026-01-10', extra: Partial<BtcTxEvent> = {}): BtcTxEvent => ({
  txid: txid(n),
  kind,
  netSats,
  inSats: Math.max(netSats, 0),
  outSats: Math.max(-netSats, 0),
  feeSats: 0,
  confirmed: true,
  time: noon(day),
  refs: ['0/0'],
  ...extra,
})

const asset = (events: BtcTxEvent[], extra: Partial<Asset> = {}): Asset => ({
  id: 'a',
  kind: 'btc-onchain',
  label: 'teste',
  source: 'x',
  quantity: 0,
  avgPriceBrl: 0,
  txHistory: { source: 'x', counts: [], events },
  ...extra,
})

const series: [string, number][] = [
  ['2026-01-10', 300_000],
  ['2026-02-10', 400_000],
]

describe('pl: preço do dia', () => {
  it('casa local, aceita até 3 dias antes e não estica o passado', () => {
    expect(priceOn(series, '2026-01-10')).toBe(300_000)
    expect(priceOn(series, '2026-01-13')).toBe(300_000)
    expect(priceOn(series, '2026-01-14')).toBeUndefined()
    expect(priceOn(series, '2025-01-10')).toBeUndefined()
  })
})

describe('pl: custo médio', () => {
  it('duas entradas, saída na proporção e taxa própria mantendo custo', () => {
    const a = asset([
      ev(1, 'receive', 50_000_000, '2026-01-10'),
      ev(2, 'receive', 50_000_000, '2026-02-10'),
      ev(3, 'send', -50_000_000, '2026-03-01'),
      ev(4, 'self', -100_000, '2026-03-02', { feeSats: 100_000 }),
    ])
    const b = btcCostBasis(a, series)
    // Custo 350 mil por 1 BTC; sair metade leva metade; a taxa não leva custo.
    expect(b?.costUsd).toBe(175_000)
    expect(b?.pricedSats).toBe(49_900_000)
    expect(b?.estimated).toBe(true)
  })

  it('correção vence a estimativa e entrada antiga sem preço fica fora', () => {
    const old = ev(1, 'receive', 10_000_000, '2024-01-10')
    const recent = ev(2, 'receive', 10_000_000, '2026-01-10')
    const b = btcCostBasis(asset([old, recent]), series)
    expect(b?.unpricedSats).toBe(10_000_000)
    expect(b?.costUsd).toBe(30_000)
    const fixed = btcCostBasis(
      asset([old, recent], { txPrices: [{ txid: txid(1), usd: 200_000 }, { txid: txid(2), usd: 280_000 }] }),
      series,
    )
    expect(fixed?.unpricedSats).toBe(0)
    expect(fixed?.costUsd).toBe(48_000)
    expect(fixed?.estimated).toBe(false)
    expect(fixed?.receives.every((r) => r.corrected)).toBe(true)
  })

  it('mistura positiva é entrada, negativa é saída; sem confirmação fora', () => {
    const b = btcCostBasis(
      asset([
        ev(1, 'mixed', 20_000_000, '2026-01-10'),
        ev(2, 'mixed', -10_000_000, '2026-02-01'),
        ev(3, 'receive', 90_000_000, '2026-02-10', { confirmed: false, time: undefined }),
      ]),
      series,
    )
    expect(b?.pricedSats).toBe(10_000_000)
    expect(b?.costUsd).toBe(30_000)
    expect(b?.receives).toHaveLength(1)
  })

  it('saída maior que o conhecido marca incompleto, sem negativo', () => {
    const b = btcCostBasis(asset([ev(1, 'receive', 1000), ev(2, 'send', -5000, '2026-02-01')]), series)
    expect(b?.incomplete).toBe(true)
    expect(b?.pricedSats).toBe(0)
    expect(b?.costUsd).toBe(0)
  })

  it('sem histórico não há custo inventado', () => {
    expect(btcCostBasis(asset([]), series)).toBeUndefined()
  })
})

describe('pl: na carteira', () => {
  const prices: Prices = { btc: { brl: 2_500_000, usd: 500_000 }, usdc: { brl: 5, usd: 1 }, updatedAt: '2026-12-09T12:00:00.000Z' }
  const history = { fetchedAt: prices.updatedAt, btcBrl: [] as [string, number][], btcUsd: series, usdcBrl: [] as [string, number][] }
  const a = asset([ev(1, 'receive', 10_000_000, '2024-01-10'), ev(2, 'receive', 10_000_000, '2026-01-10')], { quantity: 0.2 })

  it('L/P só dos sats com preço, estimado e parcial', () => {
    const v = valueAsset(a, prices, history)
    expect(v.costUsd).toBe(30_000)
    expect(v.pnlUsd).toBe(20_000)
    expect(v.pnlEstimated).toBe(true)
    expect(v.unpricedSats).toBe(10_000_000)
    const t = totals([v])
    expect(t.partial).toBe(true)
    expect(t.estimated).toBe(true)
  })

  it('preço médio informado vence o histórico', () => {
    const v = valueAsset({ ...a, avgPriceUsd: 250_000 }, prices, history)
    expect(v.costUsd).toBe(50_000)
    expect(v.pnlEstimated).toBe(false)
    expect(v.unpricedSats).toBe(0)
  })

  it('correção torta cai uma a uma, a boa e o cofre ficam', () => {
    const data = normalize({
      version: 1,
      assets: [{ ...a, txPrices: [{ txid: txid(2), brl: 280_000 }, { txid: 'zz', brl: 1 }, { txid: txid(3), brl: -5 }, { txid: txid(2), brl: 9 }] }],
      snapshots: [],
      settings: { hideBalances: false },
    })
    expect(data.assets[0].txPrices).toEqual([{ txid: txid(2), brl: 280_000 }])
  })

  it('legado em real: preço médio pausa, correção com câmbio converte e sem câmbio não inventa', () => {
    // Preço médio sem data não converte nem deixa o automático assumir.
    expect(valueAsset({ ...a, avgPriceBrl: 250_000 }, prices, history).costUsd).toBe(0)
    const fx: [string, number][] = [['2026-01-10', 5]]
    const old = asset([ev(2, 'receive', 10_000_000, '2026-01-10')], {
      txPrices: [{ txid: txid(2), brl: 1_400_000 }],
    })
    expect(btcCostBasis(old, series, fx)?.costUsd).toBe(28_000)
    expect(btcCostBasis(old, series, [])?.unpricedSats).toBe(10_000_000)
    // Migração grava o dólar ao lado, nunca apaga o real.
    expect(migrateTxPrices(old, fx).txPrices).toEqual([{ txid: txid(2), brl: 1_400_000, usd: 280_000 }])
    expect(migrateTxPrices(old, []).txPrices).toEqual(old.txPrices)
  })
})

describe('pl: média ponderada manual', () => {
  it('só a diferença ganha preço novo; o custo antigo fica', () => {
    // 1 unidade a 100 + 1 a 200 = média 150, não 200 nem 100.
    expect(weightedAvgPrice(1, 100, 2, 200)).toBe(150)
    expect(weightedAvgPrice(3, 100, 4, 200)).toBe(125)
    // Transferência própria é a mesma conta com o custo antigo informado.
    expect(weightedAvgPrice(1, 100, 2, 80)).toBe(90)
  })

  it('diminuir mantém a média e partir do zero usa o preço da diferença', () => {
    expect(weightedAvgPrice(2, 150, 1, 999)).toBe(150)
    expect(weightedAvgPrice(2, 150, 2, 999)).toBe(150)
    expect(weightedAvgPrice(0, 150, 1, 200)).toBe(200)
  })
})

describe('pl: custo do DePix pelo dia da compra', () => {
  // Câmbio inventado: R$ 5 por dólar num dia, R$ 4 em outro.
  const fx: [string, number][] = [
    ['2026-01-10', 5],
    ['2026-02-10', 4],
  ]
  it('1 DePix é R$ 1 dividido pelo câmbio guardado daquele dia', () => {
    expect(depixCostOn(fx, '2026-01-10', '2026-12-09')).toEqual({ usd: 0.2, fx: 5, fxDate: '2026-01-10' })
    // Até 3 dias de buraco usa o ponto anterior, dizendo qual foi.
    expect(depixCostOn(fx, '2026-01-12', '2026-12-09')).toEqual({ usd: 0.2, fx: 5, fxDate: '2026-01-10' })
    // Compras em dias diferentes misturam pela média ponderada de sempre.
    const a = depixCostOn(fx, '2026-01-10', '2026-12-09')
    const b = depixCostOn(fx, '2026-02-10', '2026-12-09')
    if (!('usd' in a) || !('usd' in b)) throw new Error('sem câmbio')
    expect(weightedAvgPrice(100, a.usd, 200, b.usd)).toBeCloseTo(0.225)
  })

  it('fora da série, buraco grande, futuro e data torta não inventam câmbio', () => {
    expect(depixCostOn(fx, '2025-01-10', '2026-12-09')).toEqual({ error: 'sem-cambio' })
    expect(depixCostOn(fx, '2026-01-20', '2026-12-09')).toEqual({ error: 'sem-cambio' })
    expect(depixCostOn([], '2026-01-10', '2026-12-09')).toEqual({ error: 'sem-cambio' })
    expect(depixCostOn(fx, '2026-12-10', '2026-12-09')).toEqual({ error: 'futura' })
    expect(depixCostOn(fx, '2026-02-31', '2026-12-09')).toEqual({ error: 'invalida' })
  })
})
