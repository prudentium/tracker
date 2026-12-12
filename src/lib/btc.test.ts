import { describe, expect, it, vi } from 'vitest'
import {
  addressInSource,
  chainPageCursor,
  classifyTx,
  historyCoverage,
  needsHistoryFetch,
  fetchBtcBalance,
  looksLikeInvoice,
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

  it('invoice, LNURL e chave de node têm cara própria; nome normal não', () => {
    // Fragmentos inventados: o rótulo corta em 40 caracteres.
    expect(looksLikeInvoice('lnbc2500u1pvjluezpp5qqqsyqcyq5rqwzqfpg9scrgwpugp34xsejvtdghgqn0h9ynqp4sp5kgerxehn9')).toBe(true)
    expect(looksLikeInvoice('lnbc2500u1pvjluezpp5qqqsyqcyq5rqwzqfp')).toBe(true)
    expect(looksLikeInvoice('lightning:lnbc1pvjluezpp5qqqsyqcyq5rqwzqfpg9')).toBe(true)
    expect(looksLikeInvoice('lnurl1dp68gurn8ghj7ampd3kx2ar0veekzar0wd5xjtnrdakj7tnhv4kxctttdehhwm30d3h82unvwqhhx')).toBe(true)
    expect(looksLikeInvoice(`02${'ab'.repeat(32)}`)).toBe(true)
    expect(looksLikeSecret('lnbc2500u1pvjluezpp5qqqsyqcyq5rqwzqfp')).toBe(true)
    for (const name of ['Lightning', 'Spark', 'lnbc', 'Carteira do dia a dia', 'L-BTC SideSwap', 'DePix']) {
      expect(looksLikeInvoice(name)).toBe(false)
    }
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
    expect(classifyTx(tx([['fora', 10_100]], [['bc1qminha', 10_000]]), wallet)).toMatchObject({ kind: 'receive', netSats: 10_000 })
    // A taxa não é mais gravada no evento: ninguém a lê (o detalhe calcula na hora).
    expect(classifyTx(tx([['fora', 10_100]], [['bc1qminha', 10_000]]), wallet)).not.toHaveProperty('feeSats')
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
    expect(parseAddressStats(stats(good))).toEqual({ balance: 6_000, used: true, chainTx: 2, mempoolTx: 0, chainSats: 6_000, mempoolSats: 0 })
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
    expect(second.txHistory?.events).toEqual(first.txHistory?.events)
    expect(historyCoverage(second.txHistory)?.partial).toBe(true)
    expect(second.historyError).toContain('inválidos')
    vi.unstubAllGlobals()
  })
})

describe('btc: histórico completo e honesto', () => {
  // Endereço do vetor público do BIP84; transações todas inventadas.
  const ADDR = 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu'
  const txid = (n: number) => n.toString(16).padStart(64, '0')
  const movement = (n: number) => ({
    txid: txid(n),
    vin: [{ prevout: { scriptpubkey_address: 'fora', value: 1_100 } }],
    vout: [{ scriptpubkey_address: ADDR, value: 1_000 }],
    fee: 100,
    status: { confirmed: true, block_height: 800_000 + n, block_time: 1_700_000_000 + n * 600 },
  })
  /** Servidor inventado: ids do mais novo ao mais velho, 25 por página. */
  function server(ids: () => number[], onHistory?: (url: string) => Response | undefined) {
    const calls: string[] = []
    const fetchMock = vi.fn(async (url: string) => {
      calls.push(url)
      const list = ids()
      if (url.includes('/txs')) {
        const forced = onHistory?.(url)
        if (forced) return forced
        const after = url.split('/txs/chain/')[1]
        const start = after ? list.findIndex((n) => txid(n) === after) + 1 : 0
        return new Response(JSON.stringify(list.slice(start, start + 25).map(movement)))
      }
      return new Response(JSON.stringify({
        chain_stats: { funded_txo_sum: list.length * 1_000, spent_txo_sum: 0, tx_count: list.length },
        mempool_stats: { funded_txo_sum: 0, spent_txo_sum: 0, tx_count: 0 },
      }))
    })
    vi.stubGlobal('fetch', fetchMock)
    return { calls, historyCalls: () => calls.filter((u) => u.includes('/txs')) }
  }
  const descending = (n: number) => Array.from({ length: n }, (_, i) => n - 1 - i)

  it('pagina até o fim, confere cobertura e depois custa zero consultas', async () => {
    const s = server(() => descending(60))
    const first = await fetchBtcBalance(ADDR)
    expect(first.txHistory?.events).toHaveLength(60)
    expect(first.txHistory?.counts[0]).toMatchObject({ complete: true, chainSats: 60_000 })
    expect(historyCoverage(first.txHistory)).toEqual({ partial: false, reason: undefined, known: 60, total: 60 })
    expect(s.historyCalls()).toHaveLength(3)
    const second = await fetchBtcBalance(ADDR, undefined, { history: first.txHistory })
    expect(second.txHistory?.events).toHaveLength(60)
    expect(s.historyCalls()).toHaveLength(3)
    vi.unstubAllGlobals()
  })

  it('cancelar guarda o parcial com cursor e retomar não rebusca o novo', async () => {
    const c = new AbortController()
    const s = server(() => descending(60), (url) => {
      if (url.endsWith('/txs')) c.abort()
      return undefined
    })
    const first = await fetchBtcBalance(ADDR, undefined, { signal: c.signal })
    expect(first.txHistory?.events).toHaveLength(25)
    expect(first.txHistory?.counts[0].cursor).toBe(txid(35))
    expect(first.historyError).toBeUndefined()
    expect(historyCoverage(first.txHistory)).toMatchObject({ partial: true, reason: 'incompleto', known: 25, total: 60 })
    const before = s.historyCalls().length
    const second = await fetchBtcBalance(ADDR, undefined, { history: first.txHistory })
    expect(second.txHistory?.events).toHaveLength(60)
    expect(historyCoverage(second.txHistory)?.partial).toBe(false)
    expect(s.historyCalls().slice(before).every((u) => u.includes('/txs/chain/'))).toBe(true)
    vi.unstubAllGlobals()
  })

  it('com mudança, só páginas novas até reencontrar o conhecido', async () => {
    let n = 30
    const s = server(() => descending(n))
    const first = await fetchBtcBalance(ADDR)
    const before = s.historyCalls().length
    n = 32
    const second = await fetchBtcBalance(ADDR, undefined, { history: first.txHistory })
    expect(second.txHistory?.events).toHaveLength(32)
    expect(historyCoverage(second.txHistory)?.partial).toBe(false)
    expect(s.historyCalls().length - before).toBe(1)
    vi.unstubAllGlobals()
  })

  it('cofre antigo truncado é parcial na leitura e retoma do mais velho guardado', async () => {
    const s = server(() => descending(60))
    const legacy = {
      source: ADDR,
      counts: [{ ref: 'endereco', chain: 60, mempool: 0 }],
      events: descending(60).slice(0, 25).map((n) => ({
        txid: txid(n), kind: 'receive' as const, netSats: 1_000, inSats: 1_000, outSats: 0, feeSats: 100,
        confirmed: true, blockHeight: 800_000 + n, time: 1_700_000_000 + n * 600, refs: ['endereco'],
      })),
    }
    expect(historyCoverage(legacy)).toMatchObject({ partial: true, reason: 'incompleto', known: 25, total: 60 })
    const done = await fetchBtcBalance(ADDR, undefined, { history: legacy })
    expect(done.txHistory?.events).toHaveLength(60)
    expect(s.historyCalls().every((u) => u.includes('/txs/chain/'))).toBe(true)
    vi.unstubAllGlobals()
  })

  it('429 para na hora, com erro dito e sem insistir', async () => {
    const s = server(() => descending(60), () => new Response('limite', { status: 429 }))
    const r = await fetchBtcBalance(ADDR)
    expect(r.historyError).toContain('limitou')
    expect(s.historyCalls()).toHaveLength(1)
    expect(historyCoverage(r.txHistory)?.partial).toBe(true)
    vi.unstubAllGlobals()
  })

  it('lacuna de páginas novas cancelada retoma sem buraco no meio', async () => {
    let n = 30
    const c = new AbortController()
    let cancel = false
    server(() => descending(n), (url) => {
      if (cancel && url.endsWith('/txs')) c.abort()
      return undefined
    })
    const first = await fetchBtcBalance(ADDR)
    n = 90
    cancel = true
    const partial = await fetchBtcBalance(ADDR, undefined, { history: first.txHistory, signal: c.signal })
    expect(partial.txHistory?.counts[0].gap).toBeDefined()
    expect(historyCoverage(partial.txHistory)?.partial).toBe(true)
    cancel = false
    const done = await fetchBtcBalance(ADDR, undefined, { history: partial.txHistory })
    expect(done.txHistory?.events).toHaveLength(90)
    expect(historyCoverage(done.txHistory)?.partial).toBe(false)
    vi.unstubAllGlobals()
  })

  it('teto do cofre é erro dito e parcial, sem apagar o que havia', async () => {
    server(() => descending(20_001))
    const cache = {
      source: ADDR,
      counts: [{ ref: 'endereco', chain: 20_000, mempool: 0, complete: true }],
      events: descending(20_000).map((n) => ({
        txid: txid(n), kind: 'receive' as const, netSats: 1_000, inSats: 1_000, outSats: 0, feeSats: 100,
        confirmed: true, blockHeight: 800_000 + n, time: 1_700_000_000 + n, refs: ['endereco'],
      })),
    }
    const r = await fetchBtcBalance(ADDR, undefined, { history: cache })
    expect(r.txHistory?.events).toHaveLength(20_000)
    expect(r.historyError).toContain('grande demais')
    expect(historyCoverage(r.txHistory)).toMatchObject({ partial: true, reason: 'limite' })
    vi.unstubAllGlobals()
  })

  it('cobertura: teto e saldo que não bate são parciais com motivo', () => {
    const cache = {
      source: 'x', counts: [{ ref: 'endereco', chain: 1, mempool: 0, chainSats: 2_000, complete: true }],
      events: [{ txid: txid(1), kind: 'receive' as const, netSats: 1_000, inSats: 1_000, outSats: 0, feeSats: 0, confirmed: true, refs: ['endereco'] }],
    }
    expect(historyCoverage(cache)).toMatchObject({ partial: true, reason: 'divergente' })
    expect(historyCoverage({ ...cache, capped: true })).toMatchObject({ partial: true, reason: 'limite' })
  })
})
