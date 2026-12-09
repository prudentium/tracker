import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  breakdown,
  buildSeries,
  findDuplicateSource,
  monthlyGains,
  normalizeSource,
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
