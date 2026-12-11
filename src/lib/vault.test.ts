import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PBKDF2_ITERATIONS, createSession } from './crypto'
import { emptyVault, type VaultData } from './types'
import { changeVaultPassword, normalize, readStoredBlob, saveVault, unlockBlob, upgradeVault } from './vault'

const store = new Map<string, string>()
beforeEach(() => {
  store.clear()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
    removeItem: (k: string) => store.delete(k),
  })
})

const asset = { id: 'a1', kind: 'lightning', label: 'Teste', quantity: 0.001, avgPriceBrl: 500_000 }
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
    // Primeira versão: sem meta, sem atraso, sem btcSats, sem inEquivalent.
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

  it('descarta campos desconhecidos e cache de preços torto, sem trancar o cofre', () => {
    const d = normalize(
      vault({
        futuro: { qualquer: 'coisa' },
        prices: { btc: { brl: 500_000 }, usdc: { brl: 5 }, updatedAt: '2026-12-09T00:00:00.000Z' },
        history: { fetchedAt: 'ontem', btcBrl: [], usdcBrl: [] },
      }),
    )
    expect(d).not.toHaveProperty('futuro')
    expect(d.prices).toBeUndefined()
    expect(d.history).toBeUndefined()
    expect(d.assets).toHaveLength(1)
  })

  it('cofre de antes da moeda única abre: legado preservado, btcUsd vazio', () => {
    const d = normalize(
      vault({
        history: {
          fetchedAt: '2026-12-09T12:00:00.000Z',
          btcBrl: [['2026-12-09', 500_000]],
          usdcBrl: [['2026-12-09', 5]],
        },
      }),
    )
    expect(d.assets[0].avgPriceBrl).toBe(500_000)
    expect(d.assets[0].avgPriceUsd).toBeUndefined()
    expect(d.history?.btcUsd).toEqual([])
    expect(d.history?.btcBrl).toHaveLength(1)
    expect(d.snapshots[0].usd).toBe(90)
  })

  it('data de custo do DePix é aditiva: antigo abre, torta é descartada', () => {
    const depix = { id: 'd1', kind: 'depix', label: 'DePix', quantity: 100, avgPriceBrl: 0, avgPriceUsd: 0.2 }
    expect(normalize(vault({ assets: [{ ...depix, costDate: '2026-01-10' }] })).assets[0].costDate).toBe('2026-01-10')
    expect(normalize(vault({ assets: [depix] })).assets[0].costDate).toBeUndefined()
    expect(normalize(vault({ assets: [{ ...depix, costDate: 'ontem' }] })).assets[0].costDate).toBeUndefined()
  })

  it('compras de L-BTC são aditivas: antigo abre, torta cai uma a uma', () => {
    const lbtc = { id: 'l1', kind: 'lbtc', label: 'L-BTC', quantity: 0.01, avgPriceBrl: 0, avgPriceUsd: 90_000 }
    const compra = { date: '2026-12-10', sats: 100_000, depix: 550, usdPerBtc: 100_000, real: true }
    expect(normalize(vault({ assets: [lbtc] })).assets[0].purchases).toBeUndefined()
    expect(normalize(vault({ assets: [{ ...lbtc, purchases: [compra] }] })).assets[0].purchases).toEqual([compra])
    // Compra sem data conhecida fica sem data, não ganha hoje inventado.
    const semData = { sats: 50_000, usdPerBtc: 90_000, real: false }
    expect(normalize(vault({ assets: [{ ...lbtc, purchases: [semData] }] })).assets[0].purchases).toEqual([semData])
    // Sem DePix é mercado na entrada; real sem DePix é incoerente e cai.
    const mercado = { date: '2026-12-09', sats: 50_000, usdPerBtc: 90_000, real: false }
    const d = normalize(vault({ assets: [{ ...lbtc, purchases: [compra, mercado, { ...mercado, real: true }, { date: '32-13-99', sats: 1, usdPerBtc: 1, real: false }, { date: '2026-12-08', sats: 0, usdPerBtc: 1, real: false }] }] }))
    expect(d.assets[0].purchases).toEqual([compra, mercado])
    // Compra em ativo que não é L-BTC não entra.
    expect(normalize(vault({ assets: [{ ...asset, purchases: [compra] }] })).assets[0].purchases).toBeUndefined()
  })

  it('compra nova sem preço sobrevive ao abrir; preço torto sem real coerente cai', () => {
    const lbtc = { id: 'l1', kind: 'lbtc', label: 'L-BTC', quantity: 0.01, avgPriceBrl: 0, avgPriceUsd: 90_000 }
    // Desde a remoção do L/P, a compra não guarda preço: sem usdPerBtc
    // nem real, o registro fica — e não ganha preço inventado.
    const semPreco = { date: '2026-12-10', sats: 100_000, depix: 550 }
    expect(normalize(vault({ assets: [{ ...lbtc, purchases: [semPreco] }] })).assets[0].purchases).toEqual([semPreco])
    const semDataSemPreco = { sats: 50_000 }
    expect(normalize(vault({ assets: [{ ...lbtc, purchases: [semDataSemPreco] }] })).assets[0].purchases).toEqual([semDataSemPreco])
    // Preço sem real é incoerente e cai; real sem preço é campo torto —
    // cai o campo, fica a compra, como o restante do lote.
    const d = normalize(
      vault({ assets: [{ ...lbtc, purchases: [semPreco, { sats: 50_000, usdPerBtc: 90_000 }, { sats: 50_000, real: true }, { sats: 50_000, usdPerBtc: 0, real: false }] }] }),
    )
    expect(d.assets[0].purchases).toEqual([semPreco, { sats: 50_000 }])
  })

  it('o que restou do lote é aditivo: válido fica, torto cai e a compra fica', () => {
    const lbtc = { id: 'l1', kind: 'lbtc', label: 'L-BTC', quantity: 0.01, avgPriceBrl: 0, avgPriceUsd: 90_000 }
    const compra = { date: '2026-12-10', sats: 100_000, depix: 550, usdPerBtc: 100_000, real: true }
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
    const lbtc = { id: 'l1', kind: 'lbtc', label: 'L-BTC', quantity: 0.01, avgPriceBrl: 0 }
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
    const lbtc = { id: 'l1', kind: 'lbtc', label: 'L-BTC', quantity: 0.01, avgPriceBrl: 0 }
    expect(normalize(vault({ assets: [{ ...lbtc, txLabels: [label] }] })).assets[0].txLabels).toBeUndefined()
  })

  it('rejeita ativo inválido', () => {
    for (const bad of [
      { ...asset, kind: 'doge' },
      { ...asset, quantity: -1 },
      { ...asset, quantity: Number.NaN },
      { ...asset, quantity: Number.POSITIVE_INFINITY },
      { ...asset, avgPriceBrl: '500' },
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
    const upgraded = await upgradeVault('senha de teste longa', { ...session, iterations: 100_000 }, data())
    expect(upgraded.iterations).toBe(PBKDF2_ITERATIONS)
    const stored = readStoredBlob()
    if (!stored) throw new Error('sem cofre')
    expect(stored.iterations).toBe(PBKDF2_ITERATIONS)
    expect((await unlockBlob('senha de teste longa', stored)).data.assets).toHaveLength(1)
  }, 60_000)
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
