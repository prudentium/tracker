import { describe, expect, it } from 'vitest'
import type { Asset } from './types'
import { debitDepix, lbtcPurchase, realCostUsdPerBtc } from './liquid'

// Tudo inventado: nenhum valor, saldo ou compra de ninguém.
const asset = (extra: Partial<Asset>): Asset => ({
  id: 'x',
  kind: 'lbtc',
  label: 'Teste',
  quantity: 0.01,
  avgPriceBrl: 0,
  ...extra,
})

describe('realCostUsdPerBtc', () => {
  it('DePix pago pelo câmbio do dia, dividido pelos sats que entraram', () => {
    // 550 DePix a R$ 5,50 por dólar = US$ 100 por 0,001 BTC = US$ 100.000 por BTC.
    expect(realCostUsdPerBtc(550, 100_000, 5.5)).toBeCloseTo(100_000, 6)
    // Spread e taxa já dentro: pagou mais DePix pelo mesmo sats, custo maior.
    expect(realCostUsdPerBtc(561, 100_000, 5.5)).toBeCloseTo(102_000, 6)
  })

  it('recusa o que não dá custo: zero, negativo ou sem número', () => {
    expect(realCostUsdPerBtc(0, 100_000, 5.5)).toBeUndefined()
    expect(realCostUsdPerBtc(550, 0, 5.5)).toBeUndefined()
    expect(realCostUsdPerBtc(550, 100_000, 0)).toBeUndefined()
    expect(realCostUsdPerBtc(-10, 100_000, 5.5)).toBeUndefined()
    expect(realCostUsdPerBtc(Number.NaN, 100_000, 5.5)).toBeUndefined()
  })
})

describe('lbtcPurchase', () => {
  it('real só com DePix pago; sem ele, mercado na entrada', () => {
    expect(lbtcPurchase('2026-12-10', 100_000, 100_000, 550)).toEqual({
      date: '2026-12-10',
      sats: 100_000,
      depix: 550,
      usdPerBtc: 100_000,
      real: true,
    })
    expect(lbtcPurchase('2026-12-10', 100_000, 90_000)).toEqual({
      date: '2026-12-10',
      sats: 100_000,
      usdPerBtc: 90_000,
      real: false,
    })
    const semDepix = lbtcPurchase('2026-12-10', 100_000, 90_000, 0)
    expect(semDepix.real).toBe(false)
    expect(semDepix.depix).toBeUndefined()
    expect('depix' in semDepix).toBe(false)
  })
})

describe('debitDepix', () => {
  const depix = (id: string, quantity: number): Asset => asset({ id, kind: 'depix', label: 'DePix', quantity })

  it('baixa só do primeiro DePix e nunca passa de zero', () => {
    const list = [asset({ id: 'l' }), depix('d1', 1000), depix('d2', 500)]
    expect(debitDepix(list, 250).map((a) => a.quantity)).toEqual([0.01, 750, 500])
    expect(debitDepix(list, 2000).map((a) => a.quantity)).toEqual([0.01, 0, 500])
  })

  it('sem DePix cadastrado ou sem gasto, nada muda', () => {
    const list = [asset({ id: 'l' })]
    expect(debitDepix(list, 100).map((a) => a.quantity)).toEqual([0.01])
    expect(debitDepix([depix('d1', 100)], 0)[0].quantity).toBe(100)
    expect(debitDepix([depix('d1', 100)], -5)[0].quantity).toBe(100)
  })
})
