import { describe, expect, it, vi } from 'vitest'
import {
  addressInSource,
  chainPageCursor,
  classifyTx,
  mergeTxEvents,
  needsHistoryFetch,
  fetchBtcBalance,
  looksLikeSecret,
  needsFullScan,
  parseAddressStats,
  parseBtcSource,
  parseEsploraTxs,
  planChainScan,
  previewFirstAddress,
  scanBatchSize,
  scanDone,
  usableScanCache,
  type ChainScanPlan,
  type EsploraTx,
} from './btc'

// Vetores públicos dos BIPs, nunca chaves de ninguém.
// BIP84, conta 0 da frase de teste pública do BIP39.
const ZPUB =
  'zpub6rFR7y4Q2AijBEqTUquhVz398htDFrtymD9xYYfG1m4wAcvPhXNfE3EfH1r1ADqtfSdVCToUG868RvUUkgDKf31mGDtKsAYz2oz2AGutZYs'
// BIP32, vetor de teste 1, chave pública mestra.
const XPUB =
  'xpub661MyMwAqRbcFtXgS5sYJABqqG9YLmC4Q1Rdap9gSE8NqtwybGhePY2gZ29ESFjqJoCu1Rupje8YtGqsefD265TMg7usUDFdp6W1EGMcet8'

describe('btc: derivação', () => {
  it('zpub do BIP84 deriva o primeiro endereço do vetor', () => {
    expect(previewFirstAddress(ZPUB)).toBe('bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu')
  })

  it('xpub do BIP32 deriva endereço legado de forma estável', () => {
    expect(previewFirstAddress(XPUB)).toBe('12CL4K2eVqj7hQTix7dM7CVHCkpP17Pry3')
  })

  it('descriptor wpkh com origem e <0;1> equivale à zpub', () => {
    const desc = `wpkh([73c5da0a/84h/0h/0h]${ZPUB}/<0;1>/*)`
    expect(previewFirstAddress(desc)).toBe('bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu')
    const spec = parseBtcSource(desc)
    expect(spec.type).toBe('xpub')
    if (spec.type === 'xpub') {
      expect(spec.script).toBe('wpkh')
      expect(spec.chains).toEqual([[0], [1]])
    }
  })

  it('descriptor de cadeia única e sem cadeia', () => {
    const single = parseBtcSource(`wpkh(${ZPUB}/1/*)`)
    if (single.type === 'xpub') expect(single.chains).toEqual([[1]])
    const flat = parseBtcSource(`wpkh(${ZPUB}/*)`)
    if (flat.type === 'xpub') expect(flat.chains).toEqual([[]])
  })

  it('tipo de endereço escolhido na mão vence o prefixo', () => {
    expect(previewFirstAddress(ZPUB, 'sh-wpkh')).toMatch(/^3/)
    expect(previewFirstAddress(ZPUB, 'tr')).toMatch(/^bc1p/)
    expect(previewFirstAddress(ZPUB, 'pkh')).toMatch(/^1/)
    expect(previewFirstAddress(ZPUB, 'auto')).toMatch(/^bc1q/)
  })

  it('ignora checksum de descriptor colado', () => {
    expect(previewFirstAddress(`wpkh(${ZPUB}/<0;1>/*)#abcd1234`)).toBe(
      'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu',
    )
  })
})

describe('btc: entrada', () => {
  it('aceita endereço único conhecido', () => {
    // Endereço do bloco gênese, público.
    const genesis = '1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa'
    expect(parseBtcSource(genesis)).toEqual({ type: 'address', address: genesis })
    expect(previewFirstAddress(genesis)).toBe(genesis)
  })

  it('rejeita vazio, lixo, testnet e multisig', () => {
    expect(() => parseBtcSource('  ')).toThrow('Informe')
    expect(() => parseBtcSource('não é endereço')).toThrow('inválido')
    expect(() => parseBtcSource('tpub123')).toThrow('mainnet')
    expect(() => parseBtcSource('Zpub123')).toThrow('Multisig')
    expect(() => parseBtcSource(`wpkh(${ZPUB}/0/1/*)`)).toThrow('não suportado')
    expect(previewFirstAddress('lixo')).toBeNull()
  })

  it('bloqueia segredos antes de qualquer parse', () => {
    expect(looksLikeSecret(`xprv${'9'.repeat(40)}`)).toBe(true)
    expect(looksLikeSecret(Array(12).fill('palavra').join(' '))).toBe(true)
    expect(looksLikeSecret(ZPUB)).toBe(false)
    expect(() => parseBtcSource(`xprv${'9'.repeat(40)}`)).toThrow('Nunca insira')
  })
})

describe('btc: varredura com cache', () => {
  /** Roda o planejador puro contra um conjunto de índices usados. */
  const simulate = (plan: ChainScanPlan, used: number[]) => {
    const queried: number[] = []
    let streak = 0
    let index = 0
    while (!scanDone(plan, index - 1, streak)) {
      const size = scanBatchSize(plan, index, streak)
      for (let k = 0; k < size; k++) {
        queried.push(index + k)
        streak = used.includes(index + k) ? 0 : streak + 1
      }
      index += size
    }
    return queried
  }
  const chain = (used: number[]) => ({ prefix: [0], used, highestUsed: used.at(-1) ?? -1 })

  it('completa sem cache para depois de 20 sem uso', () => {
    expect(simulate(planChainScan(undefined, true), [])).toHaveLength(20)
    expect(simulate(planChainScan(undefined, true), [0, 2, 9])).toEqual(
      Array.from({ length: 30 }, (_, i) => i),
    )
  })

  it('rápida confere pulados abaixo do último usado e só 5 além', () => {
    // 5 foi entregue, esquecido e recebeu depois: a rápida pega.
    const queried = simulate(planChainScan(chain([0, 2, 9]), false), [0, 2, 5, 9])
    expect(queried).toEqual(Array.from({ length: 15 }, (_, i) => i))
    expect(simulate(planChainScan(chain([]), false), [])).toHaveLength(5)
  })

  it('rápida não para num buraco antes de um índice conhecido', () => {
    expect(simulate(planChainScan(chain([0, 10]), false), [0, 10])).toHaveLength(16)
  })

  it('movimento na borda empurra o intervalo junto', () => {
    expect(simulate(planChainScan(chain([9]), false), [9, 14])).toHaveLength(20)
    expect(simulate(planChainScan(chain([9]), true), [9])).toHaveLength(30)
  })

  it('cache velho, ausente ou com data estranha pede varredura completa', () => {
    const now = Date.parse('2026-12-09T12:00:00.000Z')
    const cache = (fullScanAt: string) => ({
      source: ZPUB,
      script: 'wpkh' as const,
      chains: [chain([0])],
      fullScanAt,
    })
    expect(needsFullScan(undefined, now)).toBe(true)
    expect(needsFullScan(cache('2026-12-08T12:00:00.000Z'), now)).toBe(false)
    expect(needsFullScan(cache('2026-12-02T12:00:00.000Z'), now)).toBe(true)
    expect(needsFullScan(cache('2026-12-10T12:00:00.000Z'), now)).toBe(true)
    expect(needsFullScan(cache('ontem'), now)).toBe(true)
  })

  it('trocar origem, tipo ou cadeias invalida o cache', () => {
    const cache = {
      source: ZPUB,
      script: 'wpkh' as const,
      chains: [chain([0]), { prefix: [1], used: [], highestUsed: -1 }],
      fullScanAt: '2026-12-09T12:00:00.000Z',
    }
    expect(usableScanCache(cache, ZPUB, 'wpkh', [[0], [1]])).toBe(cache)
    expect(usableScanCache(cache, XPUB, 'wpkh', [[0], [1]])).toBeUndefined()
    expect(usableScanCache(cache, ZPUB, 'tr', [[0], [1]])).toBeUndefined()
    expect(usableScanCache(cache, ZPUB, 'wpkh', [[0]])).toBeUndefined()
    expect(usableScanCache(cache, ZPUB, 'wpkh', [[0], [2]])).toBeUndefined()
  })

  it('endereço derivado é reconhecido dentro da xpub, sem rede', () => {
    expect(addressInSource('bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu', ZPUB)).toBe(true)
    expect(addressInSource('1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa', ZPUB)).toBe(false)
    expect(addressInSource('bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu', 'lixo')).toBe(false)
  })

  it('cancelado antes de começar não consulta servidor nenhum', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const c = new AbortController()
    c.abort()
    await expect(fetchBtcBalance(ZPUB, 'auto', { signal: c.signal })).rejects.toMatchObject({
      name: 'AbortError',
    })
    expect(fetchMock).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })
})

describe('btc: histórico', () => {
  const wallet = new Map([['bc1qminha', '0/0'], ['bc1qtroco', '1/0']])
  const tx = (vin: [string, number][], vout: [string, number][], extra: Partial<EsploraTx> = {}): EsploraTx => ({
    txid: 'a'.repeat(64),
    vin: vin.map(([a, value]) => ({ prevout: { scriptpubkey_address: a, value } })),
    vout: vout.map(([a, value]) => ({ scriptpubkey_address: a, value })),
    status: { confirmed: true, block_height: 900_000, block_time: 1_700_000_000 },
    ...extra,
  })

  it('classifica recebimento, envio com troco, consolidação e mistura', () => {
    expect(classifyTx(tx([['fora', 10_100]], [['bc1qminha', 10_000]]), wallet)).toMatchObject({ kind: 'receive', netSats: 10_000, feeSats: 100 })
    expect(classifyTx(tx([['bc1qminha', 10_000]], [['fora', 6_000], ['bc1qtroco', 3_900]]), wallet)).toMatchObject({ kind: 'send', netSats: -6_100, inSats: 3_900, refs: ['0/0', '1/0'] })
    expect(classifyTx(tx([['bc1qminha', 10_000], ['bc1qtroco', 5_000]], [['bc1qminha', 14_800]]), wallet)).toMatchObject({ kind: 'self', netSats: -200 })
    expect(classifyTx(tx([['bc1qminha', 10_000], ['fora', 10_000]], [['bc1qtroco', 9_900], ['outra', 9_900]]), wallet)).toMatchObject({ kind: 'mixed', netSats: -100 })
    expect(classifyTx(tx([['fora', 10_000]], [['outra', 9_900]]), wallet)).toBeUndefined()
  })

  it('sem confirmação fica sem hora, e paginação só continua com página cheia', () => {
    const pending = tx([['fora', 10_000]], [['bc1qminha', 9_900]], { status: { confirmed: false } })
    expect(classifyTx(pending, wallet)).toMatchObject({ confirmed: false, time: undefined })
    const page = Array.from({ length: 25 }, (_, i) => ({ ...tx([], []), txid: String(i).padStart(64, '0') }))
    expect(chainPageCursor(page)).toBe(page[24].txid)
    expect(chainPageCursor(page.slice(0, 24))).toBeUndefined()
  })

  it('pula endereço sem mudança, mas mempool e varredura completa sempre consultam', () => {
    expect(needsHistoryFetch({ chain: 3, mempool: 0 }, 3, 0, false)).toBe(false)
    expect(needsHistoryFetch({ chain: 3, mempool: 0 }, 4, 0, false)).toBe(true)
    expect(needsHistoryFetch({ chain: 3, mempool: 1 }, 3, 1, false)).toBe(true)
    expect(needsHistoryFetch({ chain: 3, mempool: 0 }, 3, 0, true)).toBe(true)
    expect(needsHistoryFetch(undefined, 0, 0, false)).toBe(true)
  })

  it('reconsulta apaga RBF do cache sem tocar no resto, sem duplicar txid', () => {
    const event = (txid: string, refs: string[]) => ({ txid, kind: 'receive' as const, netSats: 1, inSats: 1, outSats: 0, feeSats: 0, confirmed: true, refs })
    const merged = mergeTxEvents([event('a'.repeat(64), ['0/0']), event('b'.repeat(64), ['0/1'])], new Set(['0/0']), [event('c'.repeat(64), ['0/0', '1/0'])])
    expect(merged.map((e) => e.txid[0]).sort()).toEqual(['b', 'c'])
  })

  it('busca o histórico uma vez e pula o endereço que não mudou', async () => {
    const addr = '1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa'
    const stats = { chain_stats: { funded_txo_sum: 10_000, spent_txo_sum: 0, tx_count: 1 }, mempool_stats: { funded_txo_sum: 0, spent_txo_sum: 0, tx_count: 0 } }
    const movement = { ...tx([['fora', 10_100]], [[addr, 10_000]]) }
    const fetchMock = vi.fn(async (url: string) => new Response(JSON.stringify(url.endsWith('/txs') ? [movement] : stats)))
    vi.stubGlobal('fetch', fetchMock)
    const first = await fetchBtcBalance(addr)
    expect(first.txHistory?.events).toHaveLength(1)
    const second = await fetchBtcBalance(addr, undefined, { history: first.txHistory })
    expect(second.txHistory?.events).toHaveLength(1)
    expect(fetchMock.mock.calls.filter(([u]) => String(u).endsWith('/txs'))).toHaveLength(1)
    vi.unstubAllGlobals()
  })
})

describe('btc: fronteira de rede', () => {
  const stats = (chain: Record<string, unknown>, mempool: Record<string, unknown> = { funded_txo_sum: 0, spent_txo_sum: 0, tx_count: 0 }) => ({
    chain_stats: chain,
    mempool_stats: mempool,
  })
  const good = { funded_txo_sum: 10_000, spent_txo_sum: 4_000, tx_count: 2 }

  it('saldo confere campo a campo, e mempool negativo com total são passa', () => {
    expect(parseAddressStats(stats(good))).toEqual({ balance: 6_000, used: true, chainTx: 2, mempoolTx: 0 })
    expect(parseAddressStats(stats(good, { funded_txo_sum: 0, spent_txo_sum: 6_000, tx_count: 1 })).balance).toBe(0)
    for (const bad of [
      {},
      stats({ funded_txo_sum: 10_000, tx_count: 2 }),
      stats({ ...good, funded_txo_sum: '10000' }),
      stats({ ...good, funded_txo_sum: 10_000.5 }),
      stats({ ...good, spent_txo_sum: 10_001 }),
      stats({ ...good, funded_txo_sum: 2_100_000_000_000_001 }),
      stats({ ...good, tx_count: 1_000_001 }),
      stats(good, { funded_txo_sum: 0, spent_txo_sum: 6_001, tx_count: 1 }),
      stats({ ...good, tx_count: -1 }),
      null,
      [],
    ]) {
      expect(() => parseAddressStats(bad)).toThrow('inválidos')
    }
  })

  const movement = (extra: Record<string, unknown> = {}) => ({
    txid: 'a'.repeat(64),
    vin: [{ prevout: { scriptpubkey_address: 'fora', value: 10_100 } }],
    vout: [{ scriptpubkey_address: 'minha', value: 10_000 }],
    fee: 100,
    status: { confirmed: true, block_height: 900_000, block_time: 1_700_000_000 },
    ...extra,
  })

  it('histórico torto falha a página inteira, sem filtrar em silêncio', () => {
    expect(parseEsploraTxs([movement()])).toHaveLength(1)
    // Coinbase sem prevout e saída sem endereço (OP_RETURN) são legítimos.
    expect(parseEsploraTxs([movement({ vin: [{ prevout: null }], vout: [{ value: 0 }, { scriptpubkey_address: 'minha', value: 10_000 }], fee: 0 })])).toHaveLength(1)
    expect(parseEsploraTxs([movement({ status: { confirmed: false } })])[0].status).toEqual({ confirmed: false })
    for (const bad of [
      [movement({ txid: 'curto' })],
      [movement({ vout: [{ scriptpubkey_address: 'minha', value: -1 }] })],
      [movement({ vout: [{ scriptpubkey_address: 'minha', value: 10_000.5 }] })],
      [movement({ fee: 99 })],
      [movement({ vout: [{ scriptpubkey_address: 'minha', value: 10_101 }], fee: undefined })],
      [movement({ status: { confirmed: true, block_height: 900_000 } })],
      [movement({ status: { confirmed: true, block_height: 900_000, block_time: 100_000_000_000 } })],
      [movement({ vin: [] })],
      [movement(), movement()],
      [movement(), { lixo: true }],
      'histórico',
    ]) {
      expect(() => parseEsploraTxs(bad)).toThrow()
    }
    expect(() => parseEsploraTxs(Array.from({ length: 101 }, (_, i) => movement({ txid: String(i).padStart(64, '0') })))).toThrow('grande demais')
  })

  it('índice conhecido além do teto é erro dito, sem consultar servidor', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const cache = {
      source: ZPUB,
      script: 'wpkh' as const,
      chains: [
        { prefix: [0], used: [10_000], highestUsed: 10_000 },
        { prefix: [1], used: [], highestUsed: -1 },
      ],
      fullScanAt: new Date().toISOString(),
    }
    await expect(fetchBtcBalance(ZPUB, 'auto', { cache })).rejects.toThrow('10000 endereços')
    expect(fetchMock).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })

  it('histórico quebrado mantém o cache bom, traz o saldo e diz o erro', async () => {
    const addr = '1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa'
    let broken = false
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith('/txs')) return new Response(JSON.stringify(broken ? [{ lixo: true }] : [movement({ vout: [{ scriptpubkey_address: addr, value: 10_000 }] })]))
      return new Response(JSON.stringify(stats({ funded_txo_sum: broken ? 12_000 : 10_000, spent_txo_sum: 0, tx_count: broken ? 2 : 1 })))
    })
    vi.stubGlobal('fetch', fetchMock)
    const first = await fetchBtcBalance(addr)
    broken = true
    const second = await fetchBtcBalance(addr, undefined, { history: first.txHistory })
    expect(second.btc).toBe(12_000 / 1e8)
    expect(second.txHistory).toEqual(first.txHistory)
    expect(second.historyError).toContain('inválidos')
    vi.unstubAllGlobals()
  })
})
