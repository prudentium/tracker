/**
 * BTC on-chain: aceita endereço único, xpub/ypub/zpub ou descriptor
 * (pkh, sh(wpkh), wpkh, tr). Os endereços são derivados no navegador e os
 * saldos consultados em mempool.space. Nenhuma chave privada é aceita.
 */
import { HDKey } from '@scure/bip32'
import * as btc from '@scure/btc-signer'
import { isAbortError, sleep, throwIfAborted, withTimeout } from './net'
import type { BtcChainScan, BtcHistoryCache, BtcScanCache, BtcTxEvent, ScriptType } from './types'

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
  chainTx: number
  mempoolTx: number
}

const MAX_ATTEMPTS = 6
const REQUEST_TIMEOUT_MS = 8_000
// Sticks to whichever Esplora server last answered so one slow host doesn't stall every request.
let preferredServer = 0

async function esploraJson(path: string, signal?: AbortSignal, attempt = 0): Promise<unknown> {
  throwIfAborted(signal)
  const serverIndex = (preferredServer + attempt) % ESPLORA.length
  const api = ESPLORA[serverIndex]
  let res: Response
  try {
    res = await fetch(`${api}${path}`, { signal: withTimeout(signal, REQUEST_TIMEOUT_MS) })
    if (res.ok) preferredServer = serverIndex
  } catch (e) {
    // Cancelar não é falha de rede: não tenta de novo nem troca de servidor.
    if (isAbortError(e) || signal?.aborted) throw new DOMException('Cancelado', 'AbortError')
    // Esplora servers return 429 without CORS headers, so the browser surfaces it as a network error.
    if (attempt + 1 >= MAX_ATTEMPTS) throw new Error('Servidores BTC indisponíveis ou limitando requisições. Tente de novo em instantes.')
    await sleep(1000 * 2 ** Math.floor(attempt / ESPLORA.length), signal)
    return esploraJson(path, signal, attempt + 1)
  }
  if ((res.status === 429 || res.status >= 500) && attempt + 1 < MAX_ATTEMPTS) {
    await sleep(1000 * 2 ** Math.floor(attempt / ESPLORA.length), signal)
    return esploraJson(path, signal, attempt + 1)
  }
  if (!res.ok) throw new Error(`Servidor BTC respondeu ${res.status}`)
  return res.json()
}

async function fetchAddress(addr: string, signal?: AbortSignal): Promise<AddrStats> {
  const j = (await esploraJson(`/address/${addr}`, signal)) as {
    chain_stats: { funded_txo_sum: number; spent_txo_sum: number; tx_count: number }
    mempool_stats: { funded_txo_sum: number; spent_txo_sum: number; tx_count: number }
  }
  const c = j.chain_stats
  const m = j.mempool_stats
  const sats = c.funded_txo_sum - c.spent_txo_sum + m.funded_txo_sum - m.spent_txo_sum
  return { balance: sats, used: c.tx_count + m.tx_count > 0, chainTx: c.tx_count, mempoolTx: m.tx_count }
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
  const usedAddresses: UsedAddress[] = []
  while (!scanDone(plan, index - 1, unusedStreak)) {
    throwIfAborted(signal)
    const indices = Array.from({ length: scanBatchSize(plan, index, unusedStreak) }, (_, k) => index + k)
    const addresses = indices.map((i) => addressAt(spec, [...prefix, i]))
    const results = await Promise.all(addresses.map((a) => fetchAddress(a, signal)))
    for (const [k, r] of results.entries()) {
      sats += r.balance
      if (r.used) {
        used.push(indices[k])
        usedAddresses.push({ ref: `${prefix.join('/')}/${indices[k]}`, address: addresses[k], chain: r.chainTx, mempool: r.mempoolTx })
      }
      unusedStreak = r.used ? 0 : unusedStreak + 1
    }
    scanned += indices.length
    index += indices.length
    onScanned?.(scanned)
    if (!scanDone(plan, index - 1, unusedStreak)) await sleep(BATCH_DELAY_MS, signal)
  }
  const chain: BtcChainScan = { prefix, used, highestUsed: used.at(-1) ?? -1 }
  return { sats, scanned, chain, usedAddresses }
}


/** Endereço usado nesta varredura. O endereço em si nunca é gravado. */
interface UsedAddress {
  ref: string
  address: string
  chain: number
  mempool: number
}

/** O pedaço da transação do Esplora que o histórico usa. */
export interface EsploraTx {
  txid: string
  vin: { prevout?: { scriptpubkey_address?: string; value: number } | null }[]
  vout: { scriptpubkey_address?: string; value: number }[]
  fee?: number
  status: { confirmed: boolean; block_height?: number; block_time?: number }
}

/**
 * Classifica uma transação para a carteira inteira, não para um endereço:
 * troco não vira recebimento e consolidação não vira venda.
 *
 * - receive: nada saiu da carteira
 * - send: todas as entradas são da carteira e algo saiu dela (troco incluído)
 * - self: entradas e saídas só da carteira; o líquido é a taxa
 * - mixed: entradas da carteira misturadas com de fora (CoinJoin, payjoin
 *   e afins). O líquido é verdade, mas não é uma compra nem uma venda limpa.
 *
 * Limites ditos: enviar para outro ativo cadastrado do próprio usuário
 * aparece como send aqui e receive lá, e a cadeia sabe quando chegou, não
 * quanto foi pago fora dela.
 */
export function classifyTx(tx: EsploraTx, wallet: Map<string, string>): BtcTxEvent | undefined {
  const refOf = (a?: string) => (a ? wallet.get(a.toLowerCase()) : undefined)
  const refs = new Set<string>()
  let outSats = 0
  let inSats = 0
  let totalIn = 0
  let allPrevouts = true
  for (const v of tx.vin) {
    if (!v.prevout) {
      allPrevouts = false
      continue
    }
    totalIn += v.prevout.value
    const ref = refOf(v.prevout.scriptpubkey_address)
    if (ref) {
      outSats += v.prevout.value
      refs.add(ref)
    }
  }
  let totalOut = 0
  for (const v of tx.vout) {
    totalOut += v.value
    const ref = refOf(v.scriptpubkey_address)
    if (ref) {
      inSats += v.value
      refs.add(ref)
    }
  }
  if (!refs.size) return undefined
  const allInputsMine = tx.vin.length > 0 && tx.vin.every((v) => refOf(v.prevout?.scriptpubkey_address))
  const allOutputsMine = tx.vout.length > 0 && tx.vout.every((v) => refOf(v.scriptpubkey_address))
  const kind: BtcTxEvent['kind'] =
    outSats === 0 ? 'receive' : allInputsMine && allOutputsMine ? 'self' : allInputsMine ? 'send' : 'mixed'
  return {
    txid: tx.txid,
    kind,
    netSats: inSats - outSats,
    inSats,
    outSats,
    feeSats: tx.fee ?? (allPrevouts ? Math.max(0, totalIn - totalOut) : 0),
    confirmed: tx.status.confirmed,
    blockHeight: tx.status.block_height,
    time: tx.status.block_time,
    refs: [...refs].sort(),
  }
}

/**
 * Endereço sem mudança de contagem e sem nada no mempool não é consultado
 * de novo. Com mempool, sempre: RBF troca o txid sem mudar a contagem.
 * Varredura completa refaz tudo, o que também corrige um reorg raro de
 * mesma contagem.
 */
export function needsHistoryFetch(
  cached: { chain: number; mempool: number } | undefined,
  chain: number,
  mempool: number,
  full: boolean,
): boolean {
  return full || !cached || cached.chain !== chain || cached.mempool !== mempool || mempool > 0 || cached.mempool > 0
}

/** Esplora devolve 25 confirmadas por página; a próxima parte da última. */
export function chainPageCursor(txs: EsploraTx[]): string | undefined {
  const confirmed = txs.filter((t) => t.status.confirmed)
  return confirmed.length >= 25 ? confirmed.at(-1)?.txid : undefined
}

/**
 * Junta o cache com o que acabou de vir: movimento que toca um índice
 * reconsultado sai do cache (RBF e reorg somem) e volta, se ainda existir,
 * pela resposta nova. O resto fica como estava.
 */
export function mergeTxEvents(cached: BtcTxEvent[], refetched: Set<string>, fresh: BtcTxEvent[]): BtcTxEvent[] {
  const kept = cached.filter((e) => !e.refs.some((r) => refetched.has(r)))
  const byTxid = new Map(kept.map((e) => [e.txid, e]))
  for (const e of fresh) byTxid.set(e.txid, e)
  return [...byTxid.values()].sort((a, b) => (a.time ?? Infinity) - (b.time ?? Infinity) || a.txid.localeCompare(b.txid))
}

function asTxs(x: unknown): EsploraTx[] {
  if (!Array.isArray(x)) throw new Error('Servidor BTC devolveu um histórico estranho')
  return x.filter(
    (t): t is EsploraTx =>
      !!t && typeof t === 'object' && typeof (t as EsploraTx).txid === 'string' &&
      Array.isArray((t as EsploraTx).vin) && Array.isArray((t as EsploraTx).vout) &&
      !!(t as EsploraTx).status,
  )
}

async function fetchAddressTxs(addr: string, signal?: AbortSignal): Promise<EsploraTx[]> {
  const byTxid = new Map<string, EsploraTx>()
  let page = asTxs(await esploraJson(`/address/${addr}/txs`, signal))
  for (const t of page) byTxid.set(t.txid, t)
  // Teto de páginas: endereço com milhares de movimentos não trava o app.
  for (let i = 0; i < 40; i++) {
    const cursor = chainPageCursor(page)
    if (!cursor) break
    await sleep(BATCH_DELAY_MS, signal)
    page = asTxs(await esploraJson(`/address/${addr}/txs/chain/${cursor}`, signal))
    const before = byTxid.size
    for (const t of page) byTxid.set(t.txid, t)
    if (!page.length || byTxid.size === before) break
  }
  return [...byTxid.values()]
}

/** O histórico só vale para a origem e o tipo que o geraram. */
export function usableHistory(
  cache: BtcHistoryCache | undefined,
  source: string,
  script: Exclude<ScriptType, 'auto'> | undefined,
): BtcHistoryCache | undefined {
  return cache && cache.source === source.trim() && cache.script === script ? cache : undefined
}

async function updateHistory(
  used: UsedAddress[],
  cached: BtcHistoryCache | undefined,
  full: boolean,
  source: string,
  script: Exclude<ScriptType, 'auto'> | undefined,
  signal?: AbortSignal,
): Promise<BtcHistoryCache> {
  const counts = new Map((cached?.counts ?? []).map((c) => [c.ref, c]))
  const changed = used.filter((u) => needsHistoryFetch(counts.get(u.ref), u.chain, u.mempool, full))
  const wallet = new Map(used.map((u) => [u.address.toLowerCase(), u.ref]))
  const fresh = new Map<string, BtcTxEvent>()
  for (let i = 0; i < changed.length; i += CONCURRENCY) {
    throwIfAborted(signal)
    const batch = changed.slice(i, i + CONCURRENCY)
    const lists = await Promise.all(batch.map((u) => fetchAddressTxs(u.address, signal)))
    for (const tx of lists.flat()) {
      const event = classifyTx(tx, wallet)
      if (event) fresh.set(event.txid, event)
    }
    if (i + CONCURRENCY < changed.length) await sleep(BATCH_DELAY_MS, signal)
  }
  const events = mergeTxEvents(cached?.events ?? [], new Set(changed.map((u) => u.ref)), [...fresh.values()])
  if (events.length > 20_000) throw new Error('Histórico grande demais para o cofre')
  return {
    source: source.trim(),
    script,
    counts: used.map(({ ref, chain, mempool }) => ({ ref, chain, mempool })),
    events,
  }
}

/**
 * Histórico é o melhor esforço: servidor fora do ar mantém o cache anterior
 * e não derruba o saldo que acabou de vir. Cancelar, não: cancela tudo.
 */
async function historyOrCached(
  used: UsedAddress[],
  cached: BtcHistoryCache | undefined,
  full: boolean,
  source: string,
  script: Exclude<ScriptType, 'auto'> | undefined,
  signal?: AbortSignal,
): Promise<BtcHistoryCache | undefined> {
  try {
    return await updateHistory(used, cached, full, source, script, signal)
  } catch (e) {
    if (isAbortError(e) || signal?.aborted) throw new DOMException('Cancelado', 'AbortError')
    return cached
  }
}

export interface BtcFetchOptions {
  cache?: BtcScanCache
  history?: BtcHistoryCache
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
    const used = r.used ? [{ ref: 'endereco', address: spec.address, chain: r.chainTx, mempool: r.mempoolTx }] : []
    const txHistory = await historyOrCached(
      used, usableHistory(options.history, input, undefined), !!options.forceFullScan, input, undefined, options.signal,
    )
    return { btc: r.balance / 1e8, addressCount: 1, scanCache: undefined, txHistory }
  }
  const now = options.now ?? Date.now()
  const cached = usableScanCache(options.cache, input, spec.script, spec.chains)
  const full = !!options.forceFullScan || needsFullScan(cached, now)
  let sats = 0
  let count = 0
  const chains: BtcChainScan[] = []
  const usedAddresses: UsedAddress[] = []
  for (const [i, chain] of spec.chains.entries()) {
    const before = count
    const r = await scanChain(spec, chain, planChainScan(cached?.chains[i], full), options.signal, (n) =>
      options.onProgress?.(before + n),
    )
    sats += r.sats
    count += r.scanned
    chains.push(r.chain)
    usedAddresses.push(...r.usedAddresses)
  }
  const scanCache: BtcScanCache = {
    source: input.trim(),
    script: spec.script,
    chains,
    fullScanAt: full || !cached ? new Date(now).toISOString() : cached.fullScanAt,
  }
  const txHistory = await historyOrCached(
    usedAddresses, usableHistory(options.history, input, spec.script), full, input, spec.script, options.signal,
  )
  return { btc: sats / 1e8, addressCount: count, scanCache, txHistory }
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
