import { describe, expect, it, vi } from 'vitest'
import {
  addressInSource,
  fetchBtcBalance,
  looksLikeSecret,
  needsFullScan,
  parseBtcSource,
  planChainScan,
  previewFirstAddress,
  scanBatchSize,
  scanDone,
  usableScanCache,
  type ChainScanPlan,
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
