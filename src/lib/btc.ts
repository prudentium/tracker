/**
 * BTC on-chain: aceita endereço único, xpub/ypub/zpub ou descriptor
 * (pkh, sh(wpkh), wpkh, tr). Os endereços são derivados no navegador e os
 * saldos consultados em mempool.space. Nenhuma chave privada é aceita.
 */
import { HDKey } from '@scure/bip32'
import * as btc from '@scure/btc-signer'
import { isAbortError, sleep, throwIfAborted, withTimeout } from './net'
import type { BtcChainScan, BtcScanCache, ScriptType } from './types'

const ESPLORA = ['https://mempool.space/api', 'https://blockstream.info/api']
/** Intervalo da varredura completa: para depois de 20 endereços seguidos sem uso. */
export const GAP_LIMIT = 20
/** Na rápida, quantos endereços sem uso além do último conhecido são conferidos. */
export const QUICK_AHEAD = 5
/** Depois disso, a próxima atualização volta a varrer o intervalo completo. */
export const FULL_SCAN_AFTER_MS = 7 * 86_400_000
const CONCURRENCY = 2
const BATCH_DELAY_MS = 350

const VERSIONS: Record<string, { pub: number; script: Exclude<ScriptType, 'auto'> }> = {
  xpub: { pub: 0x0488b21e, script: 'pkh' },
  ypub: { pub: 0x049d7cb2, script: 'sh-wpkh' },
  zpub: { pub: 0x04b24746, script: 'wpkh' },
}

interface XpubSpec {
  type: 'xpub'
  key: HDKey
  script: Exclude<ScriptType, 'auto'>
  /** Prefixos de derivação, ex.: [[0],[1]] = recebimento + troco. */
  chains: number[][]
}
interface AddressSpec {
  type: 'address'
  address: string
}
export type BtcSource = XpubSpec | AddressSpec

/** Bloqueia qualquer coisa que pareça segredo (seed, xprv, WIF). */
export function looksLikeSecret(input: string): boolean {
  const s = input.trim()
  if (/[xyztuvXYZTUV]prv[1-9A-HJ-NP-Za-km-z]{20,}/.test(s)) return true
  if (/^[5KLc9][1-9A-HJ-NP-Za-km-z]{50,51}$/.test(s)) return true // WIF
  const words = s.split(/\s+/).filter(Boolean)
  if (words.length >= 12 && words.every((w) => /^[a-z]+$/i.test(w))) return true
  return false
}

function parseXpub(key: string, script: ScriptType | undefined, chains: number[][]): XpubSpec {
  const prefix = key.slice(0, 4)
  const v = VERSIONS[prefix]
  if (!v) {
    if (/^[tuv]pub/.test(key)) throw new Error('Apenas mainnet é suportada')
    if (/^[YZ]pub/.test(key)) throw new Error('Multisig (Ypub/Zpub) não suportado')
    throw new Error('Chave estendida desconhecida')
  }
  const hd = HDKey.fromExtendedKey(key, { private: 0, public: v.pub })
  return { type: 'xpub', key: hd, script: script && script !== 'auto' ? script : v.script, chains }
}

/** Interpreta a entrada do usuário (endereço, xpub ou descriptor). */
export function parseBtcSource(input: string, scriptType?: ScriptType): BtcSource {
  const s = input.trim().replace(/#[a-z0-9]{8}$/, '')
  if (!s) throw new Error('Informe um endereço, xpub ou descriptor')
  if (looksLikeSecret(s)) throw new Error('Nunca insira seed ou chave privada. Use apenas dados públicos.')

  // Descriptor: wpkh([fp/84h/0h/0h]xpub.../<0;1>/*)
  const desc = s.match(/^(pkh|wpkh|sh\(wpkh|tr)\((?:\[[^\]]*\])?([xyz]pub[1-9A-HJ-NP-Za-km-z]+)([^)]*)\)\)?$/)
  if (desc) {
    const [, fn, key, path] = desc
    const script = ({ pkh: 'pkh', wpkh: 'wpkh', 'sh(wpkh': 'sh-wpkh', tr: 'tr' } as const)[fn as 'pkh']
    let chains: number[][] = [[0], [1]]
    const multi = path.match(/^\/<(\d+);(\d+)>\/\*$/)
    const single = path.match(/^\/(\d+)\/\*$/)
    if (multi) chains = [[+multi[1]], [+multi[2]]]
    else if (single) chains = [[+single[1]]]
    else if (path === '/*') chains = [[]]
    else if (path) throw new Error('Caminho do descriptor não suportado')
    return parseXpub(key, script, chains)
  }

  if (/^[xyztuvYZ]pub/.test(s)) return parseXpub(s, scriptType, [[0], [1]])

  try {
    btc.Address(btc.NETWORK).decode(s)
  } catch {
    throw new Error('Endereço Bitcoin inválido')
  }
  return { type: 'address', address: s }
}

function addressAt(spec: XpubSpec, path: number[]): string {
  let node = spec.key
  for (const i of path) node = node.deriveChild(i)
  const pub = node.publicKey
  if (!pub) throw new Error('Chave pública inválida')
  const address = {
    pkh: () => btc.p2pkh(pub).address,
    'sh-wpkh': () => btc.p2sh(btc.p2wpkh(pub)).address,
    wpkh: () => btc.p2wpkh(pub).address,
    tr: () => btc.p2tr(pub.slice(1)).address,
  }[spec.script]()
  if (!address) throw new Error('Não foi possível derivar o endereço')
  return address
}

interface AddrStats {
  balance: number
  used: boolean
}

const MAX_ATTEMPTS = 6
const REQUEST_TIMEOUT_MS = 8_000
// Sticks to whichever Esplora server last answered so one slow host doesn't stall every request.
let preferredServer = 0

async function fetchAddress(addr: string, signal?: AbortSignal, attempt = 0): Promise<AddrStats> {
  throwIfAborted(signal)
  const serverIndex = (preferredServer + attempt) % ESPLORA.length
  const api = ESPLORA[serverIndex]
  let res: Response
  try {
    res = await fetch(`${api}/address/${addr}`, { signal: withTimeout(signal, REQUEST_TIMEOUT_MS) })
    if (res.ok) preferredServer = serverIndex
  } catch (e) {
    // Cancelar não é falha de rede: não tenta de novo nem troca de servidor.
    if (isAbortError(e) || signal?.aborted) throw new DOMException('Cancelado', 'AbortError')
    // Esplora servers return 429 without CORS headers, so the browser surfaces it as a network error.
    if (attempt + 1 >= MAX_ATTEMPTS) throw new Error('Servidores BTC indisponíveis ou limitando requisições. Tente de novo em instantes.')
    await sleep(1000 * 2 ** Math.floor(attempt / ESPLORA.length), signal)
    return fetchAddress(addr, signal, attempt + 1)
  }
  if ((res.status === 429 || res.status >= 500) && attempt + 1 < MAX_ATTEMPTS) {
    await sleep(1000 * 2 ** Math.floor(attempt / ESPLORA.length), signal)
    return fetchAddress(addr, signal, attempt + 1)
  }
  if (!res.ok) throw new Error(`Servidor BTC respondeu ${res.status}`)
  const j = await res.json()
  const c = j.chain_stats
  const m = j.mempool_stats
  const sats = c.funded_txo_sum - c.spent_txo_sum + m.funded_txo_sum - m.spent_txo_sum
  return { balance: sats, used: c.tx_count + m.tx_count > 0 }
}

/**
 * Como varrer uma cadeia. `minIndex` é o maior índice já conhecido: a
 * varredura nunca para antes dele, mesmo que haja um buraco grande no meio.
 * `gap` é quantos endereços seguidos sem uso precisam aparecer para parar.
 */
export interface ChainScanPlan {
  gap: number
  minIndex: number
}

export function planChainScan(cached: BtcChainScan | undefined, full: boolean): ChainScanPlan {
  return { gap: full ? GAP_LIMIT : QUICK_AHEAD, minIndex: cached?.highestUsed ?? -1 }
}

/**
 * A varredura acabou? Só quando já passou do último índice conhecido mais o
 * intervalo e os últimos endereços consultados estavam todos sem uso. Se
 * aparecer movimento perto da borda, o intervalo anda junto.
 */
export function scanDone(plan: ChainScanPlan, scannedThrough: number, unusedStreak: number): boolean {
  return scannedThrough >= plan.minIndex + plan.gap && unusedStreak >= plan.gap
}

/** Sem cache, com cache velho ou com data estranha, varre o intervalo completo. */
export function needsFullScan(cache: BtcScanCache | undefined, now = Date.now()): boolean {
  if (!cache) return true
  const age = now - Date.parse(cache.fullScanAt)
  return !Number.isFinite(age) || age < 0 || age >= FULL_SCAN_AFTER_MS
}

/** Tamanho do próximo lote, sem consultar além do fim mais cedo possível. */
export function scanBatchSize(plan: ChainScanPlan, index: number, unusedStreak: number): number {
  const earliestEnd = Math.max(plan.minIndex + plan.gap, index + plan.gap - unusedStreak - 1)
  return Math.max(1, Math.min(CONCURRENCY, earliestEnd - index + 1))
}

const samePrefix = (a: number[], b: number[]) => a.length === b.length && a.every((n, i) => n === b[i])

/**
 * O cache só vale para a origem, o tipo de endereço e as cadeias que o
 * geraram. Qualquer diferença devolve undefined e a varredura é completa.
 */
export function usableScanCache(
  cache: BtcScanCache | undefined,
  source: string,
  script: Exclude<ScriptType, 'auto'>,
  chains: number[][],
): BtcScanCache | undefined {
  if (!cache || cache.source !== source.trim() || cache.script !== script) return undefined
  if (cache.chains.length !== chains.length) return undefined
  return cache.chains.every((c, i) => samePrefix(c.prefix, chains[i])) ? cache : undefined
}

/**
 * Percorre uma cadeia desde o índice 0. Consultar também os índices pulados
 * abaixo do último usado é de propósito: um endereço entregue e esquecido
 * pode receber depois, e é exatamente esse saldo que um atalho perderia.
 * A economia vem da borda: 5 endereços sem uso na rápida, 20 na completa.
 */
async function scanChain(
  spec: XpubSpec,
  prefix: number[],
  plan: ChainScanPlan,
  signal?: AbortSignal,
  onScanned?: (scanned: number) => void,
) {
  let sats = 0
  let scanned = 0
  let unusedStreak = 0
  let index = 0
  const used: number[] = []
  while (!scanDone(plan, index - 1, unusedStreak)) {
    throwIfAborted(signal)
    const indices = Array.from({ length: scanBatchSize(plan, index, unusedStreak) }, (_, k) => index + k)
    const results = await Promise.all(
      indices.map((i) => fetchAddress(addressAt(spec, [...prefix, i]), signal)),
    )
    for (const [k, r] of results.entries()) {
      sats += r.balance
      if (r.used) used.push(indices[k])
      unusedStreak = r.used ? 0 : unusedStreak + 1
    }
    scanned += indices.length
    index += indices.length
    onScanned?.(scanned)
    if (!scanDone(plan, index - 1, unusedStreak)) await sleep(BATCH_DELAY_MS, signal)
  }
  const chain: BtcChainScan = { prefix, used, highestUsed: used.at(-1) ?? -1 }
  return { sats, scanned, chain }
}

export interface BtcFetchOptions {
  cache?: BtcScanCache
  forceFullScan?: boolean
  signal?: AbortSignal
  /** Endereços consultados até aqui, para a tela mostrar progresso. */
  onProgress?: (scanned: number) => void
  now?: number
}

/**
 * Saldo total em BTC, quantos endereços foram consultados e o cache novo.
 *
 * Rápida (com cache recente): todos os índices até o último usado conhecido,
 * pulados incluídos, mais 5 sem uso além dele. O que ela pode atrasar é só
 * saldo que chegue a mais de 5 endereços além do último usado, com 5 vazios
 * no meio; a varredura completa semanal, ou a forçada na tela, pega isso
 * até o intervalo de 20 de sempre. Carteira nenhuma entrega endereços assim
 * no uso normal, e o limite fica dito na tela.
 */
export async function fetchBtcBalance(input: string, scriptType?: ScriptType, options: BtcFetchOptions = {}) {
  const spec = parseBtcSource(input, scriptType)
  if (spec.type === 'address') {
    const r = await fetchAddress(spec.address, options.signal)
    options.onProgress?.(1)
    return { btc: r.balance / 1e8, addressCount: 1, scanCache: undefined }
  }
  const now = options.now ?? Date.now()
  const cached = usableScanCache(options.cache, input, spec.script, spec.chains)
  const full = !!options.forceFullScan || needsFullScan(cached, now)
  let sats = 0
  let count = 0
  const chains: BtcChainScan[] = []
  for (const [i, chain] of spec.chains.entries()) {
    const before = count
    const r = await scanChain(spec, chain, planChainScan(cached?.chains[i], full), options.signal, (n) =>
      options.onProgress?.(before + n),
    )
    sats += r.sats
    count += r.scanned
    chains.push(r.chain)
  }
  const scanCache: BtcScanCache = {
    source: input.trim(),
    script: spec.script,
    chains,
    fullScanAt: full || !cached ? new Date(now).toISOString() : cached.fullScanAt,
  }
  return { btc: sats / 1e8, addressCount: count, scanCache }
}

/**
 * Este endereço sai desta xpub/descriptor? Deriva localmente, sem rede, até
 * o último índice conhecido mais o intervalo completo (ou os primeiros 20,
 * sem cache), com teto para não travar a tela numa carteira enorme.
 */
export function addressInSource(
  address: string,
  input: string,
  scriptType?: ScriptType,
  cache?: BtcScanCache,
): boolean {
  let spec: BtcSource
  try {
    // Só endereço único pode estar dentro; xpub contra xpub já foi comparada.
    if (parseBtcSource(address).type !== 'address') return false
    spec = parseBtcSource(input, scriptType)
  } catch {
    return false
  }
  if (spec.type !== 'xpub') return false
  const wanted = address.trim().toLowerCase()
  const cached = usableScanCache(cache, input, spec.script, spec.chains)
  for (const [i, prefix] of spec.chains.entries()) {
    const last = Math.min((cached?.chains[i].highestUsed ?? -1) + GAP_LIMIT, 1000)
    for (let index = 0; index <= last; index++) {
      if (addressAt(spec, [...prefix, index]).toLowerCase() === wanted) return true
    }
  }
  return false
}

/** Primeiro endereço derivado (útil para o usuário conferir a xpub). */
export function previewFirstAddress(input: string, scriptType?: ScriptType): string | null {
  try {
    const spec = parseBtcSource(input, scriptType)
    return spec.type === 'address' ? spec.address : addressAt(spec, [...spec.chains[0], 0])
  } catch {
    return null
  }
}
