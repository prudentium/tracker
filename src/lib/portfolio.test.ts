import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  breakdown,
  buildSeries,
  canRecordSnapshot,
  chartDomain,
  findDuplicateSource,
  normalizeSource,
  recordTodaySnapshot,
  recordedWindow,
  refreshAll,
  totals,
  unitPrice,
  valueAsset,
} from './portfolio'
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
    const v = valueAsset(asset({ quantity: 0.5, avgPriceUsd: 80_000 }), prices)
    expect(v.valueBrl).toBe(250_000)
    expect(v.valueUsd).toBe(50_000)
    expect(v.sats).toBe(50_000_000)
    expect(v.costUsd).toBe(40_000)
    expect(v.pnlUsd).toBe(10_000)
    expect(v.pnlPct).toBeCloseTo(0.25)
  })

  it('sem preços não inventa valor nem sats', () => {
    const v = valueAsset(asset({ quantity: 1, avgPriceUsd: 80_000 }))
    expect(v.valueBrl).toBe(0)
    expect(v.sats).toBe(0)
  })

  it('DePix vale R$ 1 e converte o dólar pela cotação do BTC', () => {
    expect(unitPrice('depix', prices)).toEqual({ brl: 1, usd: 0.2 })
    expect(unitPrice('lightning', prices)).toEqual(prices.btc)
    expect(unitPrice('usdc-base', prices)).toEqual(prices.usdc)
  })

  it('caixa entra no patrimônio, mas L/P é só do BTC e caixa não é parcial', () => {
    const vals = [
      valueAsset(asset({ id: '1', quantity: 0.5, avgPriceUsd: 80_000 }), prices),
      valueAsset(asset({ id: '2', kind: 'usdc-base', quantity: 1000 }), prices),
      valueAsset(asset({ id: '3', kind: 'depix', quantity: 5000 }), prices),
    ]
    const t = totals(vals)
    // Patrimônio inteiro, caixa incluído; custo e L/P só do BTC.
    expect(t.brl).toBe(260_000)
    expect(t.usd).toBe(52_000)
    expect(t.cost).toBe(40_000)
    expect(t.pnl).toBe(10_000)
    expect(t.partial).toBe(false)
  })

  it('custo de caixa já guardado é ignorado, não vira L/P nem parcial', () => {
    const depix = valueAsset(
      asset({ id: '1', kind: 'depix', quantity: 5000, avgPriceUsd: 0.25, costDate: '2026-01-10' }),
      prices,
    )
    const usdc = valueAsset(asset({ id: '2', kind: 'usdc-base', quantity: 1000, avgPriceUsd: 0.9 }), prices)
    for (const v of [depix, usdc]) {
      expect(v.valueUsd).toBeGreaterThan(0)
      expect(v.costUsd).toBe(0)
      expect(v.pnlPct).toBeNaN()
      expect(v.avgPriceUsd).toBe(0)
    }
    // O dado continua no ativo; só o cálculo ignora.
    expect(depix.asset.avgPriceUsd).toBe(0.25)
    expect(depix.asset.costDate).toBe('2026-01-10')
    expect(totals([depix, usdc]).partial).toBe(false)
  })

  it('parcial é só faltar custo de BTC ou haver sats sem preço', () => {
    const comCusto = valueAsset(asset({ id: '1', quantity: 0.5, avgPriceUsd: 80_000 }), prices)
    const caixa = valueAsset(asset({ id: '2', kind: 'depix', quantity: 5000 }), prices)
    const lbtcSemCusto = valueAsset(asset({ id: '3', kind: 'lbtc', quantity: 0.1 }), prices)
    expect(totals([comCusto, caixa]).partial).toBe(false)
    expect(totals([comCusto, caixa, lbtcSemCusto]).partial).toBe(true)
    expect(totals([{ ...comCusto, unpricedSats: 1000 }, caixa]).partial).toBe(true)
    // L-BTC e Lightning com custo entram no L/P como BTC que são.
    const ln = valueAsset(asset({ id: '4', kind: 'lightning', quantity: 0.1, avgPriceUsd: 50_000 }), prices)
    expect(ln.costUsd).toBe(5000)
    expect(totals([comCusto, ln, caixa]).partial).toBe(false)
  })

  it('sem cotação, total não mostra perda de 100%', () => {
    const t = totals([valueAsset(asset({ quantity: 1, avgPriceUsd: 80_000 }))])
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

  const on = (points: ReturnType<typeof buildSeries>, date: string) => points.find((p) => p.date === date)

  it('só o registrado: saldo de hoje e série de preços não viram história', () => {
    const points = buildSeries(
      vault({
        assets: [asset({ quantity: 1 })],
        snapshots: [{ date: '2026-12-08', brl: 999, usd: 123, sats: 0 }],
        history: {
          fetchedAt: '2026-12-09T12:00:00.000Z',
          btcBrl: [],
          btcUsd: [
            ['2026-12-07', 490_000],
            ['2026-12-08', 500_000],
            ['2026-12-09', 510_000],
          ],
          usdcBrl: [],
        },
      }),
    )
    expect(points).toHaveLength(90)
    expect(on(points, '2026-12-07')).toEqual({ date: '2026-12-07', recorded: null })
    expect(on(points, '2026-12-08')).toEqual({ date: '2026-12-08', recorded: 123 })
    expect(on(points, '2026-12-09')).toEqual({ date: '2026-12-09', recorded: null })
  })

  it('dia sem registro é buraco no seu lugar, não dia omitido', () => {
    const points = buildSeries(
      vault({
        snapshots: [
          { date: '2026-12-05', brl: 100, usd: 20, sats: 0 },
          { date: '2026-12-09', brl: 110, usd: 22, sats: 0 },
        ],
      }),
    )
    expect(points.map((p) => p.date)).toContain('2026-12-07')
    expect(on(points, '2026-12-07')).toEqual({ date: '2026-12-07', recorded: null })
    expect(on(points, '2026-12-06')?.recorded).toBeNull()
  })

  it('janela curta corta o vazio antes, guarda buracos e o mínimo de uma semana', () => {
    const points = buildSeries(
      vault({
        snapshots: [
          { date: '2026-12-05', brl: 0, usd: 20, sats: 0 },
          { date: '2026-12-09', brl: 0, usd: 22, sats: 0 },
        ],
      }),
    )
    const w = recordedWindow(points, 90)
    expect(w).toHaveLength(7)
    expect(w.at(-1)?.date).toBe('2026-12-09')
    expect(w.filter((p) => p.recorded !== null)).toHaveLength(2)
    // História longa: começa no primeiro registro da janela, não antes.
    const old = buildSeries(
      vault({
        snapshots: [
          { date: '2026-10-20', brl: 0, usd: 10, sats: 0 },
          { date: '2026-12-09', brl: 0, usd: 22, sats: 0 },
        ],
      }),
    )
    expect(recordedWindow(old, 90)[0].date).toBe('2026-10-20')
    expect(recordedWindow(old, 30)).toHaveLength(7)
    expect(recordedWindow(buildSeries(vault({})), 90)).toEqual([])
  })

  it('um snapshot só, nenhum snapshot e fora da janela de 90 dias', () => {
    const single = buildSeries(vault({ snapshots: [{ date: '2026-12-09', brl: 999, usd: 42, sats: 0 }] }))
    expect(single.filter((p) => p.recorded !== null)).toEqual([{ date: '2026-12-09', recorded: 42 }])
    expect(buildSeries(vault({})).every((p) => p.recorded === null)).toBe(true)
    const points = buildSeries(vault({ snapshots: [{ date: '2026-01-01', brl: 1, usd: 0, sats: 0 }] }))
    expect(points).toHaveLength(90)
    expect(points.every((p) => p.recorded === null)).toBe(true)
    expect(points[0].date).toBe('2026-09-11')
    expect(points[89].date).toBe('2026-12-09')
  })

  it('domínio tem folga e não desce abaixo de zero', () => {
    expect(chartDomain([{ date: '2026-12-09', recorded: null }])).toEqual([0, 1])
    const [lo, hi] = chartDomain([
      { date: '2026-12-08', recorded: 100 },
      { date: '2026-12-09', recorded: 200 },
    ])
    expect(lo).toBeLessThan(100)
    expect(hi).toBeGreaterThan(200)
    expect(chartDomain([{ date: '2026-12-09', recorded: 1000 }])).toEqual([950, 1050])
    expect(chartDomain([{ date: '2026-12-09', recorded: 0 }, { date: '2026-12-10', recorded: 10 }])[0]).toBe(0)
  })

  it('edição manual atualiza o dia só com preços e automáticos de hoje', () => {
    const now = new Date(2026, 11, 9, 18, 0, 0)
    const today = new Date(2026, 11, 9, 9, 0, 0).toISOString()
    const yesterday = new Date(2026, 11, 8, 9, 0, 0).toISOString()
    const base = vault({
      assets: [
        asset({ id: '1', source: 'bc1qexemplo', quantity: 0.5, updatedAt: today }),
        asset({ id: '2', kind: 'lbtc', quantity: 0.1 }),
      ],
      prices: { ...prices, updatedAt: today },
      snapshots: [{ date: '2026-12-09', brl: 1, usd: 1, sats: 1 }],
    })
    const fresh = recordTodaySnapshot(base, now)
    expect(fresh.snapshots).toHaveLength(1)
    expect(fresh.snapshots[0].usd).toBe(60_000)
    expect(fresh.snapshots[0].btcSats).toBe(60_000_000)
    // Preço de ontem, saldo automático de ontem ou erro: nada de mistura de dias.
    expect(recordTodaySnapshot({ ...base, prices: { ...prices, updatedAt: yesterday } }, now).snapshots[0].usd).toBe(1)
    const staleAuto = { ...base, assets: [{ ...base.assets[0], updatedAt: yesterday }, base.assets[1]] }
    expect(recordTodaySnapshot(staleAuto, now).snapshots[0].usd).toBe(1)
    const failed = { ...base, assets: [{ ...base.assets[0], error: 'falhou' }, base.assets[1]] }
    expect(recordTodaySnapshot(failed, now).snapshots[0].usd).toBe(1)
  })
})

describe('portfolio: snapshot só de carteira inteira', () => {
  const auto = asset({ id: '1', source: 'bc1qexemplo', quantity: 0.5, updatedAt: '2026-12-09T12:00:00.000Z' })
  it('aceita fresco e manual; recusa parcial, erro e sem preços', () => {
    expect(canRecordSnapshot([auto, asset({ id: '2', kind: 'depix', quantity: 10 })], prices, [])).toBe(true)
    expect(canRecordSnapshot([{ ...auto, updatedAt: undefined }], prices, [])).toBe(false)
    expect(canRecordSnapshot([{ ...auto, error: 'falhou' }], prices, [])).toBe(false)
    expect(canRecordSnapshot([auto], prices, ['Preços: falhou'])).toBe(false)
    expect(canRecordSnapshot([auto], undefined, [])).toBe(false)
    expect(canRecordSnapshot([], prices, [])).toBe(false)
  })
})

describe('portfolio: origens duplicadas e cancelamento', () => {
  // Vetor público do BIP84, nunca chave de ninguém.
  const ZPUB =
    'zpub6rFR7y4Q2AijBEqTUquhVz398htDFrtymD9xYYfG1m4wAcvPhXNfE3EfH1r1ADqtfSdVCToUG868RvUUkgDKf31mGDtKsAYz2oz2AGutZYs'
  const first = 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu'

  it('normaliza espaços, caso do 0x/bech32 e checksum', () => {
    expect(normalizeSource('usdc-base', ' 0xAbC ')).toBe('0xabc')
    expect(normalizeSource('btc-onchain', ` ${first.toUpperCase()} `)).toBe(first)
    expect(normalizeSource('btc-onchain', `wpkh(${ZPUB}/*)#abcd1234`)).toBe(`wpkh(${ZPUB}/*)`)
    // Base58 tem caso: xpub não pode ser rebaixada.
    expect(normalizeSource('btc-onchain', ZPUB)).toBe(ZPUB)
  })

  it('mesma origem conta duas vezes; outro tipo de endereço, não', () => {
    const assets = [asset({ id: '1', label: 'fria', source: ZPUB, scriptType: 'auto' })]
    expect(findDuplicateSource(assets, { id: '2', kind: 'btc-onchain', source: ` ${ZPUB} ` })?.inside).toBe(false)
    // Automático numa zpub já é wpkh: escolher wpkh na mão continua igual.
    expect(
      findDuplicateSource(assets, { id: '2', kind: 'btc-onchain', source: ZPUB, scriptType: 'wpkh' }),
    ).toBeDefined()
    expect(
      findDuplicateSource(assets, { id: '2', kind: 'btc-onchain', source: ZPUB, scriptType: 'tr' }),
    ).toBeUndefined()
    // Editar o próprio ativo não é duplicata.
    expect(findDuplicateSource(assets, { id: '1', kind: 'btc-onchain', source: ZPUB })).toBeUndefined()
  })

  it('endereço dentro de xpub já cadastrada é avisado, nos dois sentidos', () => {
    const xpub = [asset({ id: '1', label: 'fria', source: ZPUB })]
    expect(findDuplicateSource(xpub, { id: '2', kind: 'btc-onchain', source: first })?.inside).toBe(true)
    const single = [asset({ id: '1', label: 'solto', source: first })]
    expect(findDuplicateSource(single, { id: '2', kind: 'btc-onchain', source: ZPUB })?.inside).toBe(true)
    const usdc = [asset({ id: '1', kind: 'usdc-base', source: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913' })]
    expect(
      findDuplicateSource(usdc, {
        id: '2',
        kind: 'usdc-base',
        source: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913',
      }),
    ).toBeDefined()
  })

  it('cancelar não marca erro, não registra snapshot e mantém saldos', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new DOMException('Cancelado', 'AbortError'))),
    )
    const data: VaultData = {
      version: 1,
      assets: [asset({ id: '1', source: ZPUB, quantity: 0.5 })],
      snapshots: [{ date: '2026-12-08', brl: 1, usd: 1, sats: 1 }],
      settings: { hideBalances: false },
    }
    const c = new AbortController()
    c.abort()
    const r = await refreshAll(data, { signal: c.signal })
    expect(r.cancelled).toBe(true)
    expect(r.errors).toEqual([])
    expect(r.data.snapshots).toEqual(data.snapshots)
    expect(r.data.assets[0].quantity).toBe(0.5)
    expect(r.data.assets[0].error).toBeUndefined()
    vi.unstubAllGlobals()
  })
})
