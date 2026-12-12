import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  btcAverage,
  breakdown,
  canRecordSnapshot,
  findDuplicateSource,
  normalizeSource,
  recordTodaySnapshot,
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
  ...partial,
})

describe('portfolio: valuation', () => {
  it('valoriza BTC: quantidade vezes preço de hoje, sem custo', () => {
    const v = valueAsset(asset({ quantity: 0.5, avgPriceUsd: 80_000 }), prices)
    expect(v.valueUsd).toBe(50_000)
    expect(v.sats).toBe(50_000_000)
    expect('valueBrl' in v).toBe(false)
    expect('costUsd' in v).toBe(false)
    expect('pnlUsd' in v).toBe(false)
  })

  it('sem preços não inventa valor nem sats', () => {
    const v = valueAsset(asset({ quantity: 1, avgPriceUsd: 80_000 }))
    expect(v.valueUsd).toBe(0)
    expect(v.sats).toBe(0)
  })

  it('DePix vale R$ 1 e converte o dólar pela cotação do BTC', () => {
    expect(unitPrice('depix', prices)).toEqual({ brl: 1, usd: 0.2 })
    expect(unitPrice('lightning', prices)).toEqual(prices.btc)
    expect(unitPrice('usdc-base', prices)).toEqual(prices.usdc)
  })

  it('caixa entra no patrimônio; total é só valor, sem custo nem L/P', () => {
    const vals = [
      valueAsset(asset({ id: '1', quantity: 0.5, avgPriceUsd: 80_000 }), prices),
      valueAsset(asset({ id: '2', kind: 'usdc-base', quantity: 1000 }), prices),
      valueAsset(asset({ id: '3', kind: 'depix', quantity: 5000 }), prices),
    ]
    const t = totals(vals)
    // Patrimônio inteiro, caixa incluído; custo e L/P não existem mais.
    // Sem BRL: USD é a régua única desde o PR #26.
    expect(t.usd).toBe(52_000)
    expect(t.sats).toBe(52_000_000)
    expect('brl' in t).toBe(false)
    expect('cost' in t).toBe(false)
    expect('pnl' in t).toBe(false)
  })

  it('custo guardado é ignorado no valor e continua no ativo', () => {
    const depix = valueAsset(
      asset({ id: '1', kind: 'depix', quantity: 5000, avgPriceUsd: 0.25 }),
      prices,
    )
    const usdc = valueAsset(asset({ id: '2', kind: 'usdc-base', quantity: 1000, avgPriceUsd: 0.9 }), prices)
    for (const v of [depix, usdc]) {
      expect(v.valueUsd).toBeGreaterThan(0)
      expect('costUsd' in v).toBe(false)
    }
    // O dado continua no ativo; só o cálculo ignora.
    expect(depix.asset.avgPriceUsd).toBe(0.25)
  })

  it('sem cotação, total é zero, não perda de 100%', () => {
    const t = totals([valueAsset(asset({ quantity: 1, avgPriceUsd: 80_000 }))])
    expect(t).toEqual({ usd: 0, sats: 0 })
  })

  it('breakdown separa o guardado de dólar; Lightning fica fora do total', () => {
    const vals = [
      valueAsset(asset({ id: '1', quantity: 0.5 }), prices),
      valueAsset(asset({ id: '2', kind: 'lightning', quantity: 0.1 }), prices),
      valueAsset(asset({ id: '3', kind: 'usdc-base', quantity: 1000 }), prices),
      valueAsset(asset({ id: '4', kind: 'depix', quantity: 5000 }), prices),
    ]
    const b = breakdown(vals)
    // Só on-chain no lado Bitcoin: os 10M do Lightning são para gastar.
    expect(b.btc.sats).toBe(50_000_000)
    expect('brl' in b.fiat).toBe(false)
    // 50M guardados + 1M do USDC + 1M do DePix: o total também exclui o Lightning.
    expect(totals(vals).sats).toBe(52_000_000)
    expect(totals(vals).usd).toBe(52_000)
  })
})

describe('portfolio: médio aprox. de todos os BTC', () => {
  // Tudo inventado: nenhum saldo, compra ou movimento de ninguém.
  const txid = (n: number) => n.toString(16).padStart(64, '0')
  const noon = (day: string) => Math.floor(new Date(`${day}T12:00:00`).getTime() / 1000)
  const ev = (n: number, sats: number, marketUsd?: number, day = '2026-01-10') => ({
    txid: txid(n),
    kind: 'receive' as const,
    netSats: sats,
    inSats: sats,
    outSats: 0,
    feeSats: 0,
    confirmed: true,
    time: noon(day),
    refs: ['0/0'],
    ...(marketUsd !== undefined ? { marketUsd } : {}),
  })
  const history = {
    fetchedAt: '2026-12-09T12:00:00.000Z',
    btcUsd: [
      ['2026-12-01', 90_000],
      ['2026-12-05', 95_000],
      ['2026-12-08', 100_000],
    ] as [string, number][],
    usdcBrl: [['2026-12-05', 5.5]] as [string, number][],
  }

  it('on-chain ponderado pelo mercado na entrada, combinando carteiras', () => {
    // 0,5 BTC a 80 mil + 0,1 BTC a 50 mil = 45 mil ÷ 0,6 = 75 mil.
    const a = asset({
      id: '1',
      quantity: 0.6,
      txHistory: { source: 'x', counts: [], events: [ev(1, 50_000_000, 80_000), ev(2, 10_000_000, 50_000)] },
    })
    expect(btcAverage([a], history)).toEqual({ priceUsd: 75_000, unknownSats: 0, knownSats: 60_000_000 })
    // Segunda carteira, 0,1 BTC a 60 mil: 51 mil ÷ 0,7.
    const b = asset({
      id: '2',
      quantity: 0.1,
      txHistory: { source: 'y', counts: [], events: [ev(3, 10_000_000, 60_000)] },
    })
    expect(btcAverage([a, b], history)?.priceUsd).toBeCloseTo(72_857.14, 2)
  })

  it('L-BTC: guardado, DePix com câmbio do dia e mercado no dia', () => {
    // 0,001 BTC guardado a 80 mil + 0,001 BTC de DePix a 100 mil + 0,001 BTC a mercado 100 mil:
    // 280 ÷ 0,003 = 93.333,33. Sem abertura: as compras cobrem o saldo.
    const lbtc = asset({
      id: 'l',
      kind: 'lbtc',
      quantity: 0.003,
      avgPriceUsd: 90_000,
      purchases: [
        { date: '2026-12-01', sats: 100_000, depix: 440, usdPerBtc: 80_000 },
        { date: '2026-12-05', sats: 100_000, depix: 550 },
        { date: '2026-12-08', sats: 100_000 },
      ],
    })
    expect(btcAverage([lbtc], history)).toEqual({
      priceUsd: expect.closeTo(93_333.33, 2),
      unknownSats: 0,
      knownSats: 300_000,
    })
  })

  it('lote parcialmente gasto não volta a pesar na linha', () => {
    // Compra de 100.000 sats com 40.000 restantes a 100 mil + 50.000 sem
    // preço: só os 40.000 pesam; os 60.000 gastos não voltam.
    const lbtc = asset({
      id: 'l',
      kind: 'lbtc',
      quantity: 0.0009,
      purchases: [
        { date: '2026-12-01', sats: 100_000, depix: 550, usdPerBtc: 100_000, remainingSats: 40_000 },
        { sats: 50_000, remainingSats: 50_000 },
      ],
    })
    expect(btcAverage([lbtc], history)).toEqual({ priceUsd: 100_000, unknownSats: 50_000, knownSats: 40_000 })
    // Lote zerado não pesa nada: sem custo conhecido, a linha some.
    const spent = asset({
      id: 'l',
      kind: 'lbtc',
      quantity: 0.0005,
      purchases: [
        { date: '2026-12-01', sats: 100_000, depix: 550, usdPerBtc: 100_000, remainingSats: 0 },
        { sats: 50_000, remainingSats: 50_000 },
      ],
    })
    expect(btcAverage([spent], history)).toBeUndefined()
  })

  it('Lightning fica fora do médio por desenho, mesmo com médio antigo guardado', () => {
    // Médio antigo no cofre: não pesa, porque dinheiro para gastar não tem
    // preço de entrada. Sem ele, também não pesa — e nem conta como "sem custo".
    const ln = asset({ id: '4', kind: 'lightning', quantity: 0.1, avgPriceUsd: 50_000 })
    expect(btcAverage([ln], history)).toBeUndefined()
    const semMedio = asset({ id: '5', kind: 'lightning', quantity: 0.1 })
    expect(btcAverage([semMedio], history)).toBeUndefined()
    const onchain = asset({
      id: '1',
      quantity: 0.5,
      txHistory: { source: 'x', counts: [], events: [ev(1, 50_000_000, 80_000)] },
    })
    expect(btcAverage([onchain, ln], history)).toEqual({ priceUsd: 80_000, unknownSats: 0, knownSats: 50_000_000 })
  })

  it('sats sem preço não entram na conta; sem custo nenhum, nada', () => {
    // Entrada de 2024, antes da série: sem preço. A de 2026 entra a 300 mil.
    const a = asset({
      id: '1',
      quantity: 0.2,
      txHistory: {
        source: 'x',
        counts: [],
        events: [ev(1, 10_000_000, undefined, '2024-01-10'), ev(2, 10_000_000, 300_000, '2026-01-10')],
      },
    })
    const series: [string, number][] = [['2026-01-10', 300_000]]
    const h = { ...history, btcUsd: series }
    expect(btcAverage([a], h)).toEqual({ priceUsd: 300_000, unknownSats: 10_000_000, knownSats: 10_000_000 })
    expect(btcAverage([asset({ id: '2', quantity: 0.1 })], h)).toBeUndefined()
    expect(btcAverage([], h)).toBeUndefined()
  })

  it('transferência própria carrega o custo da origem: a linha não mexe', () => {
    // Carteira A: 1 BTC a 80 mil, envia metade para a carteira B no mesmo
    // txid, num dia em que o mercado está a 300 mil. Sem carregar, a linha
    // subiria para 190 mil; carregando, fica nos 80 mil de antes.
    const send = {
      txid: txid(9),
      kind: 'send' as const,
      netSats: -50_000_000,
      inSats: 0,
      outSats: 50_000_000,
      feeSats: 0,
      confirmed: true,
      time: noon('2026-02-01'),
      refs: ['0/0'],
    }
    const a = asset({
      id: '1',
      quantity: 0.5,
      txHistory: { source: 'x', counts: [], events: [ev(1, 100_000_000, 80_000, '2026-01-10'), send] },
    })
    const b = asset({
      id: '2',
      quantity: 0.5,
      txHistory: { source: 'y', counts: [], events: [ev(9, 50_000_000, 300_000, '2026-02-01')] },
    })
    expect(btcAverage([a], history)?.priceUsd).toBe(80_000)
    expect(btcAverage([a, b], history)).toEqual({ priceUsd: 80_000, unknownSats: 0, knownSats: 100_000_000 })
  })
})

describe('portfolio: registro do dia', () => {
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

  it('registro do dia guarda a composição por ativo, com on-chain confirmado', () => {
    const now = new Date(2026, 11, 9, 18, 0, 0)
    const today = new Date(2026, 11, 9, 9, 0, 0).toISOString()
    // Saldo divergente: quantidade 0,6 BTC, mas o confirmado é 0,5 BTC —
    // o registro ancora no confirmado, não na quantidade.
    const base = vault({
      assets: [
        asset({
          id: '1',
          source: 'bc1qexemplo',
          quantity: 0.6,
          updatedAt: today,
          txHistory: {
            source: 'x',
            counts: [{ ref: '0/0', chain: 1, mempool: 0, chainSats: 50_000_000, complete: true }],
            events: [],
          },
        }),
        asset({ id: '2', kind: 'lbtc', quantity: 0.1 }),
      ],
      prices: { ...prices, updatedAt: today },
      snapshots: [],
    })
    const fresh = recordTodaySnapshot(base, now)
    expect(fresh.snapshots).toHaveLength(1)
    expect(fresh.snapshots[0].btcSats).toBe(60_000_000)
    expect(fresh.snapshots[0].byAsset).toEqual([
      { id: '1', btcSats: 50_000_000 },
      { id: '2', btcSats: 10_000_000 },
    ])
  })

  it('registro do dia exclui Lightning do total e da composição', () => {
    const now = new Date(2026, 11, 9, 18, 0, 0)
    const today = new Date(2026, 11, 9, 9, 0, 0).toISOString()
    const base = vault({
      assets: [
        asset({ id: '1', source: 'bc1qexemplo', quantity: 0.5, updatedAt: today }),
        asset({ id: '2', kind: 'lightning', quantity: 0.1 }),
      ],
      prices: { ...prices, updatedAt: today },
      snapshots: [],
    })
    const fresh = recordTodaySnapshot(base, now)
    expect(fresh.snapshots).toHaveLength(1)
    expect(fresh.snapshots[0].usd).toBe(50_000)
    expect(fresh.snapshots[0].sats).toBe(50_000_000)
    expect(fresh.snapshots[0].btcSats).toBe(50_000_000)
    expect(fresh.snapshots[0].byAsset).toEqual([{ id: '1', btcSats: 50_000_000 }])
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

describe('portfolio: histórico parcial', () => {
  const partialAsset = (over: Partial<Asset> = {}) => asset({
    quantity: 0.001,
    txHistory: {
      source: 'x',
      counts: [{ ref: 'endereco', chain: 60, mempool: 0, chainSats: 100_000, complete: false, cursor: 'b'.repeat(64) }],
      events: [{
        txid: 'a'.repeat(64), kind: 'receive', netSats: 100_000, inSats: 100_000, outSats: 0, feeSats: 0,
        confirmed: true, blockHeight: 900_000, time: 1_700_000_000, refs: ['endereco'],
      }],
    },
    txPrices: [{ txid: 'a'.repeat(64), usd: 80_000 }],
    ...over,
  })

  it('parcial conferido aparece na cobertura e na linha; saldo além do conhecido é dito', () => {
    const vals = [valueAsset(partialAsset(), prices)]
    expect(vals[0].coverage).toMatchObject({ partial: true, reason: 'incompleto' })
    // A correção de US$ 80 mil precifica o evento conhecido: linha a 80 mil.
    const history = { fetchedAt: prices.updatedAt, btcUsd: [], usdcBrl: [] }
    expect(btcAverage([partialAsset()], history)).toEqual({
      priceUsd: 80_000,
      unknownSats: 0,
      knownSats: 100_000,
    })
    // Saldo maior que o histórico conhecido: a diferença é sem custo.
    expect(btcAverage([partialAsset({ quantity: 0.002 })], history)?.unknownSats).toBe(100_000)
  })

  it('pendente segura o registro do dia', () => {
    const pending = partialAsset({ source: 'x', updatedAt: prices.updatedAt })
    if (pending.txHistory) pending.txHistory.counts[0] = { ...pending.txHistory.counts[0], mempool: 1, mempoolSats: 500 }
    expect(valueAsset(pending, prices).pendingSats).toBe(500)
    expect(canRecordSnapshot([pending], prices, [])).toBe(false)
  })
})
