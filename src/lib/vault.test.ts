import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PBKDF2_ITERATIONS, createSession, encryptJson } from './crypto'
import { btcAverage } from './portfolio'
import { btcSatsSeries } from './timeline'
import { emptyVault, type VaultData } from './types'
import { changeVaultPassword, latestActivityDay, normalize, readStoredBlob, restoreBlob, saveVault, unlockBlob, upgradeVault } from './vault'

const store = new Map<string, string>()
beforeEach(() => {
  store.clear()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
    removeItem: (k: string) => store.delete(k),
  })
})

const asset = { id: 'a1', kind: 'lightning', label: 'Teste', quantity: 0.001 }
const vault = (extra: Record<string, unknown> = {}) => ({
  version: 1,
  assets: [asset],
  snapshots: [{ date: '2026-12-08', brl: 500, usd: 90, sats: 100_000, btcSats: 100_000 }],
  settings: { hideBalances: true, goalSats: 1_000_000, lockDelayMin: 5 },
  ...extra,
})

describe('normalize', () => {
  it('aceita cofre atual e cofre antigo sem campos novos', () => {
    expect(normalize(vault()).settings.lockDelayMin).toBe(5)
    // Primeira versão: sem meta, sem atraso, sem btcSats.
    const old = normalize({
      version: 1,
      assets: [asset],
      snapshots: [{ date: '2026-12-08', brl: 500, usd: 90, sats: 100_000 }],
      settings: { hideBalances: false },
    })
    expect(old.assets).toHaveLength(1)
    expect(old.settings).toEqual({ hideBalances: false })
    expect(normalize({ assets: [] })).toEqual(emptyVault())
  })

  it('recomputa registros antigos: Lightning sai da composição e do btcSats', () => {
    const onchain = { id: 'a1', kind: 'btc-onchain', label: 'BTC', quantity: 0.5 }
    const ln = { id: 'a2', kind: 'lightning', label: 'Lightning', quantity: 0.1 }
    const d = normalize(
      vault({
        assets: [onchain, ln],
        snapshots: [
          {
            date: '2026-12-08',
            usd: 60_000,
            sats: 60_000_000,
            btcSats: 60_000,
            byAsset: [
              { id: 'a1', btcSats: 50_000 },
              { id: 'a2', btcSats: 10_000 },
            ],
          },
        ],
      }),
    )
    expect(d.snapshots[0].btcSats).toBe(50_000)
    expect(d.snapshots[0].byAsset).toEqual([{ id: 'a1', btcSats: 50_000 }])
    // Idempotente: abrir de novo não muda nada.
    expect(normalize(d)).toEqual(d)
  })

  it('registro sem composição fica como está — não há como separar o Lightning dele', () => {
    const ln = { id: 'a2', kind: 'lightning', label: 'Lightning', quantity: 0.1 }
    const d = normalize(
      vault({
        assets: [ln],
        snapshots: [{ date: '2026-12-08', usd: 60_000, sats: 60_000_000, btcSats: 60_000 }],
      }),
    )
    expect(d.snapshots[0].btcSats).toBe(60_000)
    expect(d.snapshots[0].byAsset).toBeUndefined()
  })

  it('registro só de Lightning perde a composição e fica com btcSats zero', () => {
    const ln = { id: 'a2', kind: 'lightning', label: 'Lightning', quantity: 0.1 }
    const d = normalize(
      vault({
        assets: [ln],
        snapshots: [
          {
            date: '2026-12-08',
            usd: 10_000,
            sats: 10_000_000,
            btcSats: 10_000,
            byAsset: [{ id: 'a2', btcSats: 10_000 }],
          },
        ],
      }),
    )
    expect(d.snapshots[0].btcSats).toBe(0)
    expect('byAsset' in d.snapshots[0]).toBe(false)
    expect(normalize(d)).toEqual(d)
  })

  it('descarta campos desconhecidos e cache de preços torto, sem trancar o cofre', () => {
    const d = normalize(
      vault({
        futuro: { qualquer: 'coisa' },
        prices: { btc: { brl: 500_000 }, usdc: { brl: 5 }, updatedAt: '2026-12-09T00:00:00.000Z' },
        history: { fetchedAt: 'ontem', usdcBrl: [] },
      }),
    )
    expect(d).not.toHaveProperty('futuro')
    expect(d.prices).toBeUndefined()
    expect(d.history).toBeUndefined()
    expect(d.assets).toHaveLength(1)
  })

  it('cofre de antes da moeda única abre: série em real descartada, btcUsd vazio', () => {
    const d = normalize(
      vault({
        history: {
          fetchedAt: '2026-12-09T12:00:00.000Z',
          btcBrl: [['2026-12-09', 500_000]],
          usdcBrl: [['2026-12-09', 5]],
        },
      }),
    )
    expect(d.assets[0].avgPriceUsd).toBeUndefined()
    expect(d.history?.btcUsd).toEqual([])
    expect(d.history && 'btcBrl' in d.history).toBe(false)
    expect(d.snapshots[0].usd).toBe(90)
  })

  it('campo morto do cofre antigo é descartado no abrir, sem trancar', () => {
    // Antes do purge, avgPriceBrl torto trancava o cofre; hoje é campo
    // desconhecido e some em silêncio, com o resto intacto.
    const d = normalize(
      vault({
        assets: [{ ...asset, costDate: '2026-01-10', inEquivalent: true }],
        history: { fetchedAt: '2026-12-09T12:00:00.000Z', btcBrl: 'texto', usdcBrl: [['2026-12-09', 5]] },
      }),
    )
    expect(d.assets[0]).not.toHaveProperty('avgPriceBrl')
    expect(d.assets[0]).not.toHaveProperty('costDate')
    expect(d.assets[0]).not.toHaveProperty('inEquivalent')
    expect(d.history?.btcUsd).toEqual([])
    expect(d.history && 'btcBrl' in d.history).toBe(false)
    expect(d.assets).toHaveLength(1)
  })

  it('compras de L-BTC são aditivas: antigo abre, torta cai uma a uma', () => {
    const lbtc = { id: 'l1', kind: 'lbtc', label: 'L-BTC', quantity: 0.01, avgPriceUsd: 90_000 }
    const compra = { date: '2026-12-10', sats: 100_000, depix: 550, usdPerBtc: 100_000 }
    expect(normalize(vault({ assets: [lbtc] })).assets[0].purchases).toBeUndefined()
    expect(normalize(vault({ assets: [{ ...lbtc, purchases: [compra] }] })).assets[0].purchases).toEqual([compra])
    // Compra sem data conhecida fica sem data, não ganha hoje inventado.
    const semData = { sats: 50_000, usdPerBtc: 90_000 }
    expect(normalize(vault({ assets: [{ ...lbtc, purchases: [semData] }] })).assets[0].purchases).toEqual([semData])
    // O campo `real` antigo é ignorado: a compra fica, sem ele.
    const mercado = { date: '2026-12-09', sats: 50_000, usdPerBtc: 90_000 }
    const d = normalize(vault({ assets: [{ ...lbtc, purchases: [compra, mercado, { ...mercado, sats: 60_000, real: true }, { date: '32-13-99', sats: 1, usdPerBtc: 1 }, { date: '2026-12-08', sats: 0, usdPerBtc: 1 }] }] }))
    expect(d.assets[0].purchases).toEqual([compra, mercado, { ...mercado, sats: 60_000 }])
    // Compra em ativo que não é L-BTC não entra.
    expect(normalize(vault({ assets: [{ ...asset, purchases: [compra] }] })).assets[0].purchases).toBeUndefined()
  })

  it('recargas de Lightning são aditivas: antigo abre, torta cai uma a uma', () => {
    const ln = { id: 'ln1', kind: 'lightning', label: 'Lightning', quantity: 0.002 }
    const recarga = { date: '2026-12-12', sats: 50_000, reason: 'da BlueWallet' }
    // Cofre antigo sem o campo abre; recarga sem data fica sem data.
    expect(normalize(vault({ assets: [ln] })).assets[0].topUps).toBeUndefined()
    expect(normalize(vault({ assets: [{ ...ln, topUps: [recarga, { sats: 10_000 }] }] })).assets[0].topUps).toEqual([
      recarga,
      { sats: 10_000 },
    ])
    // Torta cai uma a uma: data inválida, sats zero/fracionário, motivo de outro tipo.
    const d = normalize(
      vault({
        assets: [
          {
            ...ln,
            topUps: [recarga, { date: '2026-02-31', sats: 1 }, { sats: 0 }, { sats: 1.5 }, { sats: 5, reason: 42 }],
          },
        ],
      }),
    )
    expect(d.assets[0].topUps).toEqual([recarga])
    // Motivo longo é aparado, não derruba o registro.
    const longo = normalize(vault({ assets: [{ ...ln, topUps: [{ sats: 5, reason: 'x'.repeat(80) }] }] }))
    expect(longo.assets[0].topUps?.[0].reason).toHaveLength(40)
    // Recarga em ativo que não é Lightning não entra.
    const lbtc = { id: 'l1', kind: 'lbtc', label: 'L-BTC', quantity: 0.01 }
    expect(normalize(vault({ assets: [{ ...lbtc, topUps: [recarga] }] })).assets[0].topUps).toBeUndefined()
  })

  it('compra nova sem preço sobrevive ao abrir; preço sem real fica, preço torto cai', () => {
    const lbtc = { id: 'l1', kind: 'lbtc', label: 'L-BTC', quantity: 0.01, avgPriceUsd: 90_000 }
    // Desde a remoção do L/P, a compra não guarda preço: sem usdPerBtc
    // o registro fica — e não ganha preço inventado.
    const semPreco = { date: '2026-12-10', sats: 100_000, depix: 550 }
    expect(normalize(vault({ assets: [{ ...lbtc, purchases: [semPreco] }] })).assets[0].purchases).toEqual([semPreco])
    const semDataSemPreco = { sats: 50_000 }
    expect(normalize(vault({ assets: [{ ...lbtc, purchases: [semDataSemPreco] }] })).assets[0].purchases).toEqual([semDataSemPreco])
    // Preço antigo sem `real` fica com o preço; `real` sozinho é campo
    // morto — cai o campo, fica a compra; preço zerado derruba a compra.
    const d = normalize(
      vault({ assets: [{ ...lbtc, purchases: [semPreco, { sats: 50_000, usdPerBtc: 90_000 }, { sats: 50_000, real: true }, { sats: 50_000, usdPerBtc: 0 }] }] }),
    )
    expect(d.assets[0].purchases).toEqual([semPreco, { sats: 50_000, usdPerBtc: 90_000 }, { sats: 50_000 }])
  })

  it('o que restou do lote é aditivo: válido fica, torto cai e a compra fica', () => {
    const lbtc = { id: 'l1', kind: 'lbtc', label: 'L-BTC', quantity: 0.01, avgPriceUsd: 90_000 }
    const compra = { date: '2026-12-10', sats: 100_000, depix: 550, usdPerBtc: 100_000 }
    expect(normalize(vault({ assets: [{ ...lbtc, purchases: [{ ...compra, remainingSats: 40_000 }] }] })).assets[0].purchases).toEqual([
      { ...compra, remainingSats: 40_000 },
    ])
    // Lote zerado é válido: a compra aconteceu, só não restou nada dela.
    expect(normalize(vault({ assets: [{ ...lbtc, purchases: [{ ...compra, remainingSats: 0 }] }] })).assets[0].purchases).toEqual([
      { ...compra, remainingSats: 0 },
    ])
    // Mais do que entrou, ou quebrado: o campo cai, a compra fica inteira.
    expect(normalize(vault({ assets: [{ ...lbtc, purchases: [{ ...compra, remainingSats: 100_001 }] }] })).assets[0].purchases).toEqual([compra])
    expect(normalize(vault({ assets: [{ ...lbtc, purchases: [{ ...compra, remainingSats: 1.5 }] }] })).assets[0].purchases).toEqual([compra])
  })

  it('transferências ligadas são aditivas: antigo abre, torta cai uma a uma', () => {
    const txid = 'a'.repeat(64)
    const link = { txid, lbtcId: 'l1', sats: 101_000, feeSats: 1_000, usdPerBtc: 90_000, date: '2026-12-10' }
    const onchain = { ...asset, kind: 'btc-onchain', source: 'x' }
    expect(normalize(vault({ assets: [onchain] })).assets[0].liquidLinks).toBeUndefined()
    expect(normalize(vault({ assets: [{ ...onchain, liquidLinks: [link] }] })).assets[0].liquidLinks).toEqual([link])
    // Taxa maior ou igual ao que saiu não é taxa; txid repetido e data torta caem.
    const d = normalize(
      vault({
        assets: [
          {
            ...onchain,
            liquidLinks: [
              link,
              { ...link, txid: 'b'.repeat(64), feeSats: 101_000 },
              { ...link },
              { ...link, txid: 'c'.repeat(64), date: 'ontem' },
              { ...link, txid: 'd'.repeat(64), usdPerBtc: 0 },
            ],
          },
        ],
      }),
    )
    expect(d.assets[0].liquidLinks).toEqual([link])
    // Link em ativo que não é on-chain não entra.
    const lbtc = { id: 'l1', kind: 'lbtc', label: 'L-BTC', quantity: 0.01 }
    expect(normalize(vault({ assets: [{ ...lbtc, liquidLinks: [link] }] })).assets[0].liquidLinks).toBeUndefined()
  })

  it('rótulos manuais são aditivos: antigo abre, torto cai um a um', () => {
    const txid = 'a'.repeat(64)
    const label = { txid, label: 'buy' }
    const onchain = { ...asset, kind: 'btc-onchain', source: 'x' }
    expect(normalize(vault({ assets: [onchain] })).assets[0].txLabels).toBeUndefined()
    expect(normalize(vault({ assets: [{ ...onchain, txLabels: [label] }] })).assets[0].txLabels).toEqual([label])
    // Rótulo inválido, txid torto e duplicata caem; o bom fica.
    const d = normalize(
      vault({
        assets: [
          {
            ...onchain,
            txLabels: [
              label,
              { txid: 'b'.repeat(64), label: 'presente' },
              { ...label },
              { txid: 'curto', label: 'own' },
              { txid: 'c'.repeat(64), label: 'received' },
            ],
          },
        ],
      }),
    )
    expect(d.assets[0].txLabels).toEqual([label, { txid: 'c'.repeat(64), label: 'received' }])
    // Rótulo em ativo que não é on-chain não entra.
    const lbtc = { id: 'l1', kind: 'lbtc', label: 'L-BTC', quantity: 0.01 }
    expect(normalize(vault({ assets: [{ ...lbtc, txLabels: [label] }] })).assets[0].txLabels).toBeUndefined()
  })

  it('rejeita ativo inválido', () => {
    for (const bad of [
      { ...asset, kind: 'doge' },
      { ...asset, quantity: -1 },
      { ...asset, quantity: Number.NaN },
      { ...asset, quantity: Number.POSITIVE_INFINITY },
      { ...asset, scriptType: 'multisig' },
      { ...asset, id: '' },
      { ...asset, addressCount: 1.5 },
    ]) {
      expect(() => normalize(vault({ assets: [bad] }))).toThrow('inválidos')
    }
    expect(() => normalize(vault({ assets: [asset, asset] }))).toThrow('inválidos')
  })

  it('cache de varredura válido fica; torto é descartado sem trancar o cofre', () => {
    const scanCache = {
      source: 'zpub-de-teste',
      script: 'wpkh',
      chains: [
        { prefix: [0], used: [0, 2, 9], highestUsed: 9 },
        { prefix: [1], used: [], highestUsed: -1 },
      ],
      fullScanAt: '2026-12-09T12:00:00.000Z',
    }
    const btc = { ...asset, kind: 'btc-onchain', source: 'zpub-de-teste', scanCache }
    expect(normalize(vault({ assets: [btc] })).assets[0].scanCache).toEqual(scanCache)
    expect(normalize(vault()).assets[0].scanCache).toBeUndefined()
    for (const bad of [
      { ...scanCache, script: 'auto' },
      { ...scanCache, fullScanAt: 'ontem' },
      { ...scanCache, chains: [{ prefix: [0], used: [9, 2], highestUsed: 2 }] },
      { ...scanCache, chains: [{ prefix: [0], used: [0, 9], highestUsed: 99 }] },
      { ...scanCache, chains: [{ prefix: [0], used: [-1], highestUsed: -1 }] },
      { ...scanCache, chains: [{ prefix: [0], used: [0.5], highestUsed: 0.5 }] },
      'endereços em texto',
    ]) {
      const d = normalize(vault({ assets: [{ ...btc, scanCache: bad }] }))
      expect(d.assets[0].scanCache).toBeUndefined()
      expect(d.assets[0].quantity).toBe(asset.quantity)
    }
    // Cache em ativo que não é BTC on-chain não entra.
    expect(normalize(vault({ assets: [{ ...asset, scanCache }] })).assets[0].scanCache).toBeUndefined()
  })

  it('rejeita ajustes e registros inválidos', () => {
    expect(() => normalize(vault({ settings: { hideBalances: false, lockDelayMin: 60 * 24 } }))).toThrow()
    expect(() => normalize(vault({ settings: { hideBalances: 'sim' } }))).toThrow()
    expect(normalize(vault({ settings: { hideBalances: false, manualRefreshOnly: true } })).settings.manualRefreshOnly).toBe(true)
    expect(() => normalize(vault({ settings: { hideBalances: false, manualRefreshOnly: 'sim' } }))).toThrow()
    expect(() => normalize(vault({ settings: { hideBalances: false, goalSats: -5 } }))).toThrow()
    expect(() => normalize(vault({ snapshots: [{ date: '2026-02-31', brl: 1, usd: 1, sats: 1 }] }))).toThrow()
    expect(() => normalize(vault({ snapshots: [{ date: '2026-12-08', brl: -1, usd: 1, sats: 1 }] }))).toThrow()
    expect(() => normalize(vault({ snapshots: 'muitos' }))).toThrow()
    expect(() => normalize({ version: 2, assets: [] })).toThrow('não reconhecido')
    expect(() => normalize(null)).toThrow('não reconhecido')
  })

  it('registro novo sem BRL abre; antigo com BRL continua abrindo', () => {
    const d = normalize(vault({ snapshots: [{ date: '2026-12-08', usd: 90, sats: 100_000, btcSats: 100_000 }] }))
    expect(d.snapshots).toEqual([{ date: '2026-12-08', usd: 90, sats: 100_000, btcSats: 100_000 }])
    expect('brl' in d.snapshots[0]).toBe(false)
    const old = normalize(vault())
    expect(old.snapshots[0].brl).toBe(500)
  })

  it('composição do snapshot: antiga sem ela abre; torta é descartada uma a uma', () => {
    const d = normalize(
      vault({
        snapshots: [
          { date: '2026-12-08', usd: 90, sats: 100_000, btcSats: 100_000 },
          {
            date: '2026-12-09',
            usd: 90,
            sats: 100_000,
            btcSats: 100_000,
            byAsset: [
              { id: 'a', btcSats: 60_000 },
              { id: 'b', btcSats: 40_000 },
              { id: 'a', btcSats: 1 },
              { id: '', btcSats: 1 },
              { id: 'c', btcSats: -1 },
              { btcSats: 1 },
            ],
          },
        ],
      }),
    )
    expect('byAsset' in d.snapshots[0]).toBe(false)
    expect(d.snapshots[1].byAsset).toEqual([
      { id: 'a', btcSats: 60_000 },
      { id: 'b', btcSats: 40_000 },
    ])
    const allBad = normalize(
      vault({ snapshots: [{ date: '2026-12-09', usd: 90, sats: 100_000, btcSats: 100_000, byAsset: [{ id: '', btcSats: 1 }] }] }),
    )
    expect('byAsset' in allBad.snapshots[0]).toBe(false)
  })
})

describe('purge dos campos mortos (PR 1)', () => {
  // Cofre antigo completo, só valores inventados: 2 entradas on-chain
  // (uma pelo mercado na entrada, outra por correção em real), 2 compras
  // de L-BTC (uma com preço e lote parcial, outra sem preço), DePix com
  // os campos mortos e a série em real.
  const txidA = 'a'.repeat(64)
  const txidB = 'b'.repeat(64)
  const noon = (day: string) => Math.floor(new Date(`${day}T12:00:00`).getTime() / 1000)
  const ev = (txid: string, netSats: number, blockHeight: number) => ({
    txid,
    kind: 'receive' as const,
    netSats,
    inSats: netSats,
    outSats: 0,
    feeSats: 0,
    confirmed: true,
    blockHeight,
    time: noon('2026-01-10'),
    refs: ['0/0'],
    marketUsd: 300_000,
    marketTime: noon('2026-01-10'),
  })
  const oldVault = () => ({
    version: 1,
    assets: [
      {
        id: 'w', kind: 'btc-onchain', label: 'BTC', source: 'x', quantity: 0.2, avgPriceUsd: 250_000,
        txHistory: { source: 'x', counts: [], events: [ev(txidA, 10_000_000, 900_000), ev(txidB, 10_000_000, 900_001)] },
        txPrices: [{ txid: txidB, brl: 1_400_000 }],
        liquidLinks: [{ txid: txidB, lbtcId: 'l', sats: 101_000, feeSats: 1_000, usdPerBtc: 90_000, date: '2026-01-10' }],
      },
      {
        id: 'l', kind: 'lbtc', label: 'L-BTC', quantity: 0.0009, avgPriceUsd: 90_000,
        purchases: [
          { date: '2026-01-10', sats: 100_000, depix: 550, usdPerBtc: 100_000, real: true, remainingSats: 40_000 },
          { sats: 50_000, remainingSats: 50_000 },
        ],
      },
      { id: 'd', kind: 'depix', label: 'DePix', quantity: 100, avgPriceUsd: 0.2, costDate: '2026-01-10', inEquivalent: false },
    ],
    snapshots: [],
    history: {
      fetchedAt: '2026-12-09T12:00:00.000Z',
      btcFetchedAt: '2026-12-09T12:00:00.000Z',
      btcBrl: [['2026-01-09', 500_000]],
      btcUsd: [['2026-01-10', 300_000]],
      usdcBrl: [['2026-01-10', 5]],
    },
    settings: { hideBalances: false },
  })
  const stripDead = (v: ReturnType<typeof oldVault>) => {
    const c = JSON.parse(JSON.stringify(v)) as ReturnType<typeof oldVault>
    for (const a of c.assets as Record<string, unknown>[]) {
      delete a.avgPriceBrl
      delete a.costDate
      delete a.inEquivalent
      for (const p of (a.purchases as Record<string, unknown>[] | undefined) ?? []) delete p.real
    }
    delete (c.history as Record<string, unknown>).btcBrl
    return c
  }

  it('cofre antigo completo abre: mortos somem, linha, recibo e degraus intactos', () => {
    const d = normalize(oldVault())
    const clean = normalize(stripDead(oldVault()))
    // Nada de morto sobrevive ao abrir.
    for (const a of d.assets) {
      expect(a).not.toHaveProperty('avgPriceBrl')
      expect(a).not.toHaveProperty('costDate')
      expect(a).not.toHaveProperty('inEquivalent')
    }
    for (const p of d.assets[1].purchases ?? []) expect(p).not.toHaveProperty('real')
    expect(d.history && 'btcBrl' in d.history).toBe(false)
    // O cofre antigo e o já limpo dão exatamente o mesmo cofre.
    expect(d).toEqual(clean)
    // A linha é a mesma, com o número conferido à mão: 0,1 BTC a 300 mil
    // (mercado na entrada) + 0,1 BTC a 280 mil (1.400.000 ÷ 5) = 290 mil.
    const history = d.history as NonNullable<typeof d.history>
    const onchain = d.assets[0]
    expect(btcAverage([onchain], history)).toEqual({ priceUsd: 290_000, knownSats: 20_000_000, unknownSats: 0 })
    expect(btcAverage(d.assets, history)).toEqual(btcAverage(clean.assets, clean.history))
    // O recibo lista as mesmas 2 compras; o link guardado fica.
    expect(d.assets[1].purchases).toHaveLength(2)
    expect(d.assets[1].purchases?.[0]).toEqual({ date: '2026-01-10', sats: 100_000, depix: 550, usdPerBtc: 100_000, remainingSats: 40_000 })
    expect(d.assets[0].liquidLinks).toHaveLength(1)
    expect(d.assets[0].txPrices).toEqual([{ txid: txidB, brl: 1_400_000 }])
    // Os degraus do gráfico de sats são os mesmos.
    const now = new Date('2026-12-11T12:00:00.000Z')
    expect(btcSatsSeries(d.assets, 'all', now)).toEqual(btcSatsSeries(clean.assets, 'all', now))
  })

  it('backup antigo abre pelo restauro: mortos somem, salvar seguinte não trava', async () => {
    const session = await createSession('senha de teste longa')
    // O blob antigo carrega os campos mortos cifrados, como o app velho gravava.
    const blob = await encryptJson(session, oldVault())
    const { data } = await unlockBlob('senha de teste longa', blob)
    expect(data.assets[0]).not.toHaveProperty('avgPriceBrl')
    expect(data.history && 'btcBrl' in data.history).toBe(false)
    expect(data.assets[1].purchases).toHaveLength(2)
    const saved = await saveVault(session, data)
    expect((await unlockBlob('senha de teste longa', saved)).data).toEqual(data)
  }, 60_000)

  it('cofre já limpo: abrir, salvar e reabrir dá o mesmo cofre', async () => {
    const session = await createSession('senha de teste longa')
    const data = normalize(vault())
    expect(normalize(data)).toEqual(data)
    const blob = await saveVault(session, data)
    expect((await unlockBlob('senha de teste longa', blob)).data).toEqual(data)
  }, 60_000)

  it('preço torto na compra cai sozinho; a compra boa fica', () => {
    const lbtc = { id: 'l1', kind: 'lbtc', label: 'L-BTC', quantity: 0.01, avgPriceUsd: 90_000 }
    const boa = { date: '2026-12-10', sats: 100_000, depix: 550, usdPerBtc: 100_000 }
    expect(normalize(vault({ assets: [{ ...lbtc, purchases: [{ sats: 50_000, usdPerBtc: -5 }] }] })).assets[0].purchases).toBeUndefined()
    expect(normalize(vault({ assets: [{ ...lbtc, purchases: [boa, { sats: 50_000, usdPerBtc: 0 }] }] })).assets[0].purchases).toEqual([boa])
  })
})

describe('senha e upgrade', () => {
  const data = (): VaultData => normalize(vault())

  it('troca a senha e só a nova abre', async () => {
    const session = await createSession('senha antiga longa')
    await saveVault(session, data())

    const next = await changeVaultPassword('senha antiga longa', 'senha nova bem longa', data())
    expect(next.iterations).toBe(PBKDF2_ITERATIONS)

    const stored = readStoredBlob()
    if (!stored) throw new Error('sem cofre')
    expect((await unlockBlob('senha nova bem longa', stored)).data.assets).toHaveLength(1)
    await expect(unlockBlob('senha antiga longa', stored)).rejects.toThrow('Senha incorreta')
  }, 60_000)

  it('senha atual errada ou nova curta não altera nada', async () => {
    const session = await createSession('senha antiga longa')
    const before = await saveVault(session, data())

    await expect(changeVaultPassword('senha errada longa', 'senha nova bem longa', data())).rejects.toThrow()
    await expect(changeVaultPassword('senha antiga longa', 'curta', data())).rejects.toThrow('12')
    expect(readStoredBlob()).toEqual(before)
  }, 60_000)

  it('upgrade recifra sessão antiga e grava blob que abre', async () => {
    const session = await createSession('senha de teste longa')
    const { session: upgraded, status } = await upgradeVault('senha de teste longa', { ...session, iterations: 100_000 }, data())
    expect(status).toBe('upgraded')
    expect(upgraded.iterations).toBe(PBKDF2_ITERATIONS)
    const stored = readStoredBlob()
    if (!stored) throw new Error('sem cofre')
    expect(stored.iterations).toBe(PBKDF2_ITERATIONS)
    expect((await unlockBlob('senha de teste longa', stored)).data.assets).toHaveLength(1)
  }, 60_000)

  it('upgrade já atual devolve current sem tocar no disco', async () => {
    const session = await createSession('senha de teste longa')
    await saveVault(session, data())
    const before = readStoredBlob()
    const { session: same, status } = await upgradeVault('senha de teste longa', session, data())
    expect(status).toBe('current')
    expect(same).toBe(session)
    expect(readStoredBlob()).toEqual(before)
  }, 60_000)

  it('upgrade que falha devolve failed e mantém a sessão antiga', async () => {
    const session = await createSession('senha de teste longa')
    const old = { ...session, iterations: 100_000 }
    // Dado que o normalize recusa: a cifra falha antes de gravar.
    const bad = { ...data(), assets: [{ id: 'x' }] } as unknown as VaultData
    const { session: same, status } = await upgradeVault('senha de teste longa', old, bad)
    expect(status).toBe('failed')
    expect(same).toBe(old)
    expect(readStoredBlob()).toBeNull()
  }, 60_000)

  it('senha nova comum é recusada e nada muda', async () => {
    const session = await createSession('senha antiga longa')
    const before = await saveVault(session, data())
    await expect(changeVaultPassword('senha antiga longa', 'brasil123456', data())).rejects.toThrow('muito comum')
    expect(readStoredBlob()).toEqual(before)
  }, 60_000)
})

describe('restore do backup', () => {
  const data = (): VaultData => normalize(vault())

  it('restoreBlob: backup antigo é recifrado e o cofre abre com a senha do backup', async () => {
    // Cofre atual no aparelho, com outra senha.
    const current = await createSession('senha atual bem longa')
    await saveVault(current, data())
    // Backup gerado com outra senha, com menos iterações (sessão antiga).
    const old = await createSession('senha do backup longa')
    const backupBlob = await encryptJson({ ...old, iterations: 100_000 }, data())
    const restored = await restoreBlob('senha do backup longa', { ...old, iterations: 100_000 }, data(), backupBlob)
    expect(restored.iterations).toBe(PBKDF2_ITERATIONS)
    const stored = readStoredBlob()
    if (!stored) throw new Error('sem cofre')
    expect(stored.iterations).toBe(PBKDF2_ITERATIONS)
    expect((await unlockBlob('senha do backup longa', stored)).data.assets).toHaveLength(1)
  }, 60_000)

  it('restoreBlob: sem upgrade, grava o blob do backup tal qual', async () => {
    const session = await createSession('senha do backup longa')
    const backupBlob = await encryptJson(session, data())
    const restored = await restoreBlob('senha do backup longa', session, data(), backupBlob)
    expect(restored).toBe(session)
    expect(readStoredBlob()).toEqual(backupBlob)
  }, 60_000)

  it('latestActivityDay: o dia mais recente entre snapshots e ativos', () => {
    expect(latestActivityDay(data())).toBe('2026-12-08')
    const withAsset = normalize(vault({ assets: [{ ...asset, updatedAt: '2026-12-10T18:00:00.000Z' }] }))
    expect(latestActivityDay(withAsset)).toBe('2026-12-10')
    expect(latestActivityDay(emptyVault())).toBeUndefined()
  })
})

describe('normalize: histórico BTC', () => {
  const history = {
    source: 'xpub-falsa', script: 'wpkh',
    counts: [{ ref: '0/0', chain: 1, mempool: 0 }],
    events: [{ txid: 'a'.repeat(64), kind: 'receive', netSats: 10_000, inSats: 10_000, outSats: 0, feeSats: 100, confirmed: true, blockHeight: 900_000, time: 1_700_000_000, refs: ['0/0'] }],
  }
  const btc = (txHistory: unknown) => vault({ assets: [{ ...asset, kind: 'btc-onchain', source: 'xpub-falsa', txHistory }] })
  it('aceita histórico válido e descarta o torto sem trancar o cofre', () => {
    expect(normalize(btc(history)).assets[0].txHistory?.events).toHaveLength(1)
    expect(normalize(btc({ ...history, events: [{ ...history.events[0], netSats: 1 }] })).assets[0].txHistory).toBeUndefined()
    expect(normalize(btc({ ...history, events: [{ ...history.events[0], refs: ['bc1qendereco'] }] })).assets[0].txHistory).toBeUndefined()
    expect(normalize(btc({ ...history, counts: [{ ref: '0/0', chain: -1, mempool: 0 }] })).assets[0].txHistory).toBeUndefined()
  })

  it('taxa de evento é legado: ausente abre, presente abre e some no normalize, torta derruba o cache', () => {
    const semTaxa = { txid: 'a'.repeat(64), kind: 'receive', netSats: 10_000, inSats: 10_000, outSats: 0, confirmed: true, blockHeight: 900_000, time: 1_700_000_000, refs: ['0/0'] }
    const events = normalize(btc({ ...history, events: [semTaxa] })).assets[0].txHistory?.events
    expect(events).toHaveLength(1)
    expect(events?.[0]).not.toHaveProperty('feeSats')
    // Cofre antigo com a taxa continua abrindo, mas o campo não é carregado adiante.
    const antigo = normalize(btc(history)).assets[0].txHistory?.events
    expect(antigo).toHaveLength(1)
    expect(antigo?.[0]).not.toHaveProperty('feeSats')
    expect(normalize(btc({ ...history, events: [{ ...history.events[0], feeSats: -1 }] })).assets[0].txHistory).toBeUndefined()
  })

  it('campos de retomada são aditivos: antigo abre, novo é preservado', () => {
    expect(normalize(btc(history)).assets[0].txHistory?.counts[0].cursor).toBeUndefined()
    const novo = {
      ...history, capped: true,
      counts: [{ ref: '0/0', chain: 60, mempool: 1, chainSats: 10_000, mempoolSats: -500, complete: false, cursor: 'b'.repeat(64), gap: 'c'.repeat(64) }],
    }
    expect(normalize(btc(novo)).assets[0].txHistory).toMatchObject({ capped: true, counts: novo.counts })
    expect(normalize(btc({ ...novo, counts: [{ ...novo.counts[0], cursor: 'curto' }] })).assets[0].txHistory).toBeUndefined()
  })
})

describe('gravação: a mesma porta da abertura', () => {
  it('recusa gravar o que a abertura recusaria, com o cofre anterior intacto', async () => {
    const session = await createSession('senha de teste longa')
    const before = await saveVault(session, normalize(vault()))
    const broken = normalize(vault())
    broken.assets[0].quantity = Number.NaN
    await expect(saveVault(session, broken)).rejects.toThrow('Nada foi gravado')
    const giantError = normalize(vault())
    giantError.assets[0].error = 'x'.repeat(2001)
    await expect(saveVault(session, giantError)).rejects.toThrow('Nada foi gravado')
    expect(readStoredBlob()).toEqual(before)
    expect((await unlockBlob('senha de teste longa', before)).data.assets).toHaveLength(1)
  }, 60_000)
})
