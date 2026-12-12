/**
 * BTC on-chain: aceita endereço único, xpub/ypub/zpub ou descriptor
 * (pkh, sh(wpkh), wpkh, tr). Os endereços são derivados no navegador e os
 * saldos consultados em mempool.space. Nenhuma chave privada é aceita.
 */
import { HDKey } from '@scure/bip32'
import * as btc from '@scure/btc-signer'
import { isAbortError, readJson, sleep, throwIfAborted, withTimeout } from './net'
import { isInt, isRecord } from './validate'
import type { BtcChainScan, BtcHistoryCache, BtcHistoryCount, BtcScanCache, BtcTxEvent, ScriptType } from './types'

const ESPLORA = ['https://mempool.space/api', 'https://blockstream.info/api']
/** Intervalo da varredura completa: para depois de 20 endereços seguidos sem uso. */
export const GAP_LIMIT = 20
/** Na rápida, quantos endereços sem uso além do último conhecido são conferidos. */
export const QUICK_AHEAD = 5
/** Depois disso, a próxima atualização volta a varrer o intervalo completo. */
export const FULL_SCAN_AFTER_MS = 7 * 86_400_000
const CONCURRENCY = 2
const BATCH_DELAY_MS = 350
/** Todos os sats que vão existir: teto de qualquer saldo, soma ou transação. */
const MAX_SATS = 2_100_000_000_000_000
/** Contagem de transações por endereço, no teto que o cofre aceita. */
const MAX_TX_COUNT = 1_000_000
/**
 * Último índice de uma cadeia. Generoso pra carteira pessoal e finito de
 * propósito: servidor dizendo "usado" pra sempre vira erro dito aqui, não
 * laço de consultas sem fim.
 */
export const MAX_SCAN_INDEX = 9_999
const BTC_INVALID = 'Servidor BTC devolveu dados inválidos'
const BTC_TOO_LARGE = 'Servidor BTC devolveu uma resposta grande demais'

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

/**
 * Invoice Lightning, LNURL ou chave pública de node colada por engano.
 * O rótulo tem 40 caracteres: uma invoice inteira não cabe, mas um
 * fragmento cabe — e iria para o CSV em claro. O padrão aceita o
 * fragmento (prefixo + começo do bech32) sem pegar nome normal:
 * "Lightning", "Spark" e "lnbc" sozinho passam.
 */
export function looksLikeInvoice(input: string): boolean {
  const s = input.trim().toLowerCase().replace(/\s+/g, '')
  if (s.startsWith('lightning:')) return true
  const bech32 = '[qpzry9x8gf2tvdw0s3jn54khce6mua7l]{10,}'
  if (new RegExp(`^ln(bc|tb|bcrt|tbs)[0-9]*[munp]?1${bech32}$`).test(s)) return true
  if (new RegExp(`^lnurl1${bech32}$`).test(s)) return true
  if (/^(02|03)[0-9a-f]{64}$/.test(s)) return true // chave pública de node
  return false
}

/** Bloqueia qualquer coisa que pareça segredo (seed, xprv, WIF). */
export function looksLikeSecret(input: string): boolean {
  const s = input.trim()
  if (looksLikeInvoice(s)) return true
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
  chainSats: number
  mempoolSats: number
}

const MAX_ATTEMPTS = 6
const REQUEST_TIMEOUT_MS = 8_000
// Sticks to whichever Esplora server last answered so one slow host doesn't stall every request.
let preferredServer = 0

async function esploraJson(path: string, maxBytes: number, signal?: AbortSignal, attempt = 0): Promise<unknown> {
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
    return esploraJson(path, maxBytes, signal, attempt + 1)
  }
  // 429 dito é para parar, não para insistir nem trocar de servidor: quem
  // busca histórico guarda o parcial e retoma noutra atualização.
  if (res.status === 429) throw new Error('Servidor BTC limitou as consultas. Tente de novo mais tarde.')
  if (res.status >= 500 && attempt + 1 < MAX_ATTEMPTS) {
    await sleep(1000 * 2 ** Math.floor(attempt / ESPLORA.length), signal)
    return esploraJson(path, maxBytes, signal, attempt + 1)
  }
  if (!res.ok) throw new Error(`Servidor BTC respondeu ${res.status}`)
  return readJson(res, maxBytes, BTC_TOO_LARGE, BTC_INVALID)
}

/**
 * Saldo e contagens de um endereço, conferidos campo a campo: inteiros,
 * cadeia sem gastar mais do que recebeu e total dentro dos sats que existem.
 * Campo faltando era NaN, e NaN gravado trancava o cofre na abertura seguinte.
 */
export function parseAddressStats(j: unknown): AddrStats {
  const stats = (x: unknown) =>
    isRecord(x) && isInt(x.funded_txo_sum, MAX_SATS) && isInt(x.spent_txo_sum, MAX_SATS) && isInt(x.tx_count, MAX_TX_COUNT)
      ? { funded: x.funded_txo_sum, spent: x.spent_txo_sum, count: x.tx_count }
      : undefined
  const c = isRecord(j) ? stats(j.chain_stats) : undefined
  const m = isRecord(j) ? stats(j.mempool_stats) : undefined
  if (!c || !m || c.spent > c.funded) throw new Error(BTC_INVALID)
  // O mempool sozinho pode ser negativo (gasto de saldo confirmado); o total, não.
  const sats = c.funded - c.spent + m.funded - m.spent
  if (sats < 0 || sats > MAX_SATS) throw new Error(BTC_INVALID)
  return { balance: sats, used: c.count + m.count > 0, chainTx: c.count, mempoolTx: m.count, chainSats: c.funded - c.spent, mempoolSats: m.funded - m.spent }
}

async function fetchAddress(addr: string, signal?: AbortSignal): Promise<AddrStats> {
  return parseAddressStats(await esploraJson(`/address/${addr}`, 64_000, signal))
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
  const tooFar = () => new Error(`Varredura passou de ${MAX_SCAN_INDEX + 1} endereços numa cadeia. Nada foi gravado deste ativo.`)
  if (plan.minIndex > MAX_SCAN_INDEX) throw tooFar()
  while (!scanDone(plan, index - 1, unusedStreak)) {
    throwIfAborted(signal)
    const indices = Array.from({ length: scanBatchSize(plan, index, unusedStreak) }, (_, k) => index + k)
    if (indices.some((i) => i > MAX_SCAN_INDEX)) throw tooFar()
    const addresses = indices.map((i) => addressAt(spec, [...prefix, i]))
    const results = await Promise.all(addresses.map((a) => fetchAddress(a, signal)))
    for (const [k, r] of results.entries()) {
      sats += r.balance
      if (r.used) {
        used.push(indices[k])
        usedAddresses.push({ ref: `${prefix.join('/')}/${indices[k]}`, address: addresses[k], chain: r.chainTx, mempool: r.mempoolTx, chainSats: r.chainSats, mempoolSats: r.mempoolSats })
      }
      unusedStreak = r.used ? 0 : unusedStreak + 1
    }
    scanned += indices.length
    index += indices.length
    onScanned?.(scanned)
    if (!scanDone(plan, index - 1, unusedStreak)) await sleep(BATCH_DELAY_MS, signal)
  }
  if (sats > MAX_SATS) throw new Error(BTC_INVALID)
  const chain: BtcChainScan = { prefix, used, highestUsed: used.at(-1) ?? -1 }
  return { sats, scanned, chain, usedAddresses }
}


/** Endereço usado nesta varredura. O endereço em si nunca é gravado. */
interface UsedAddress {
  ref: string
  address: string
  chain: number
  mempool: number
  chainSats: number
  mempoolSats: number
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
  for (const v of tx.vin) {
    if (!v.prevout) continue
    const ref = refOf(v.prevout.scriptpubkey_address)
    if (ref) {
      outSats += v.prevout.value
      refs.add(ref)
    }
  }
  for (const v of tx.vout) {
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
    confirmed: tx.status.confirmed,
    blockHeight: tx.status.block_height,
    time: tx.status.block_time,
    refs: [...refs].sort(),
  }
}

/**
 * Endereço sem mudança de contagem e sem nada no mempool não é consultado
 * de novo. Com mempool, sempre: RBF troca o txid sem mudar a contagem.
 * Forçar refaz tudo, o que também corrige um reorg raro de mesma contagem;
 * a varredura completa semanal de endereços, sozinha, não rebusca histórico.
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
 * Uma página de histórico inteira, conferida transação a transação. Antes,
 * transação torta era filtrada em silêncio e valor torto entrava no L/P da
 * sessão; agora a página falha, o cache bom fica e o erro é dito. Os tetos
 * são os do cofre e os do Bitcoin: txid de 64 hexadecimais, sats inteiros
 * dentro do que existe, taxa batendo com entradas menos saídas quando as
 * entradas são conhecidas, e bloco com altura e hora de verdade.
 */
export function parseEsploraTxs(x: unknown): EsploraTx[] {
  if (!Array.isArray(x)) throw new Error('Servidor BTC devolveu um histórico estranho')
  // Esplora promete até 50 do mempool mais 25 confirmadas por página.
  if (x.length > 100) throw new Error(BTC_TOO_LARGE)
  const address = (a: unknown) => a === undefined || (typeof a === 'string' && a.length <= 200)
  const txs: EsploraTx[] = []
  for (const t of x) {
    if (!isRecord(t) || typeof t.txid !== 'string' || !/^[0-9a-f]{64}$/.test(t.txid)) throw new Error(BTC_INVALID)
    if (!Array.isArray(t.vin) || !t.vin.length || t.vin.length > 50_000) throw new Error(BTC_INVALID)
    if (!Array.isArray(t.vout) || !t.vout.length || t.vout.length > 50_000) throw new Error(BTC_INVALID)
    if (t.fee !== undefined && !isInt(t.fee, MAX_SATS)) throw new Error(BTC_INVALID)
    if (!isRecord(t.status) || typeof t.status.confirmed !== 'boolean') throw new Error(BTC_INVALID)

    const vin: EsploraTx['vin'] = []
    let totalIn = 0
    let allPrevouts = true
    for (const v of t.vin) {
      if (!isRecord(v)) throw new Error(BTC_INVALID)
      if (v.prevout === undefined || v.prevout === null) {
        allPrevouts = false
        vin.push({ prevout: null })
        continue
      }
      if (!isRecord(v.prevout) || !isInt(v.prevout.value, MAX_SATS) || !address(v.prevout.scriptpubkey_address)) throw new Error(BTC_INVALID)
      totalIn += v.prevout.value
      vin.push({ prevout: { scriptpubkey_address: v.prevout.scriptpubkey_address as string | undefined, value: v.prevout.value } })
    }
    const vout: EsploraTx['vout'] = []
    let totalOut = 0
    for (const v of t.vout) {
      if (!isRecord(v) || !isInt(v.value, MAX_SATS) || !address(v.scriptpubkey_address)) throw new Error(BTC_INVALID)
      totalOut += v.value
      vout.push({ scriptpubkey_address: v.scriptpubkey_address as string | undefined, value: v.value })
    }
    if (totalIn > MAX_SATS || totalOut > MAX_SATS) throw new Error(BTC_INVALID)
    if (allPrevouts && (totalOut > totalIn || (t.fee !== undefined && t.fee !== totalIn - totalOut))) throw new Error(BTC_INVALID)

    let status: EsploraTx['status'] = { confirmed: false }
    if (t.status.confirmed) {
      if (!isInt(t.status.block_height, 1e8) || !isInt(t.status.block_time, 4_102_444_800) || t.status.block_time < 1_200_000_000) {
        throw new Error(BTC_INVALID)
      }
      status = { confirmed: true, block_height: t.status.block_height, block_time: t.status.block_time }
    }
    txs.push({ txid: t.txid, vin, vout, fee: t.fee as number | undefined, status })
  }
  if (new Set(txs.map((t) => t.txid)).size !== txs.length) throw new Error(BTC_INVALID)
  return txs
}

/** Teto de eventos do cofre (o mesmo do validador). Bater nele é parcial dito. */
export const MAX_HISTORY_EVENTS = 20_000

const confirmedTouching = (events: Iterable<BtcTxEvent>, ref: string) =>
  [...events].filter((e) => e.confirmed && e.refs.includes(ref))

/**
 * Endereço concluído? Campo novo manda; cofre antigo, sem campo, é derivado
 * da contagem: eventos confirmados conhecidos cobrindo a contagem do servidor
 * era o caso normal, e o truncado antigo (milhares no servidor, ~1.025 no
 * cofre) aparece aqui como incompleto, sem apagar evento nem correção.
 */
const addressComplete = (c: BtcHistoryCount, known: number) => (c.complete ?? known >= c.chain) && !c.gap

export interface HistoryCoverage {
  partial: boolean
  reason?: 'incompleto' | 'limite' | 'divergente'
  /** Confirmados conhecidos, contados por endereço. */
  known: number
  /** Confirmados que o servidor diz existir, somados por endereço. */
  total: number
}

/**
 * O histórico guardado cobre o que o servidor diz? Contagem por endereço e,
 * quando o saldo confirmado por endereço está guardado, soma líquida dos
 * confirmados contra esse saldo. É isto que faz "parcial" nascer de fato
 * conferido, não de flag otimista: truncado, cancelado, teto do cofre e
 * servidor divergente caem todos aqui.
 */
export function historyCoverage(cache: BtcHistoryCache | undefined): HistoryCoverage | undefined {
  if (!cache) return undefined
  let known = 0
  let total = 0
  let incomplete = false
  let missing = false
  let extra = false
  for (const c of cache.counts) {
    const n = confirmedTouching(cache.events, c.ref).length
    known += Math.min(n, c.chain)
    total += c.chain
    if (!addressComplete(c, n)) incomplete = true
    if (n < c.chain) missing = true
    if (n > c.chain) extra = true
  }
  const confirmed = cache.events.filter((e) => e.confirmed)
  const balanceMismatch =
    cache.counts.length > 0 &&
    cache.counts.every((c) => c.chainSats !== undefined) &&
    confirmed.reduce((s, e) => s + e.netSats, 0) !== cache.counts.reduce((s, c) => s + (c.chainSats ?? 0), 0)
  const orphan = cache.counts.length === 0 && confirmed.length > 0
  const partial = !!cache.capped || incomplete || missing || extra || balanceMismatch || orphan
  return {
    partial,
    reason: cache.capped ? 'limite' : incomplete || missing ? 'incompleto' : partial ? 'divergente' : undefined,
    known,
    total,
  }
}

interface HistoryRun {
  events: Map<string, BtcTxEvent>
  counts: Map<string, BtcHistoryCount>
  wallet: Map<string, string>
  capped: boolean
  requests: number
  onProgress?: (known: number, total: number) => void
}

function historyProgress(run: HistoryRun) {
  let known = 0
  let total = 0
  for (const c of run.counts.values()) {
    known += Math.min(confirmedTouching(run.events.values(), c.ref).length, c.chain)
    total += c.chain
  }
  run.onProgress?.(known, total)
}

async function historyPage(run: HistoryRun, path: string, signal?: AbortSignal): Promise<EsploraTx[]> {
  // Uma consulta de cada vez, com respiro entre elas: endereço com milhares
  // de transações são centenas de páginas, e martelar a mempool só ganha 429.
  if (run.requests++ > 0) await sleep(BATCH_DELAY_MS, signal)
  return parseEsploraTxs(await esploraJson(path, 16_000_000, signal))
}

/** Entra a página no cache. Falso só no teto do cofre, sem avançar cursor. */
function applyTxs(run: HistoryRun, txs: EsploraTx[]): boolean {
  for (const tx of txs) {
    const event = classifyTx(tx, run.wallet)
    if (!event) continue
    if (event.refs.length > 1000 || (!run.events.has(event.txid) && run.events.size >= MAX_HISTORY_EVENTS)) {
      run.capped = true
      return false
    }
    run.events.set(event.txid, event)
  }
  historyProgress(run)
  return true
}

type PageEnd = 'end' | 'known' | 'capped'

/**
 * Páginas cada vez mais velhas a partir de um txid, até o fim, até reencontrar
 * o conhecido ou até o teto. O cursor pedido anda a cada página gravada:
 * cancelar ou tomar limite no meio deixa o estado exatamente onde parou.
 */
async function olderPages(
  run: HistoryRun,
  u: UsedAddress,
  state: BtcHistoryCount,
  from: string,
  track: 'cursor' | 'gap',
  known: Set<string> | undefined,
  seen: Set<string> | undefined,
  signal?: AbortSignal,
): Promise<PageEnd> {
  let cursor = from
  for (;;) {
    const page = await historyPage(run, `/address/${u.address}/txs/chain/${cursor}`, signal)
    const confirmed = page.filter((t) => t.status.confirmed)
    if (!confirmed.length) return 'end'
    for (const t of confirmed) seen?.add(t.txid)
    if (!applyTxs(run, page)) return 'capped'
    const last = confirmed.at(-1)?.txid as string
    state[track] = last
    if (known && confirmed.some((t) => known.has(t.txid))) return 'known'
    if (confirmed.length < 25 || last === cursor) return 'end'
    cursor = last
  }
}

function dropUnconfirmed(run: HistoryRun, ref: string) {
  for (const e of [...run.events.values()]) {
    if (!e.confirmed && e.refs.includes(ref)) run.events.delete(e.txid)
  }
}

/**
 * O endereço inteiro, do mais novo ao fim. Só no fim é que confirmado velho
 * que não apareceu sai do cache (reorg): cancelar ou falhar no meio mantém o
 * cache bom e o cursor onde parou, e a próxima atualização retoma daí.
 */
async function fullAddress(run: HistoryRun, u: UsedAddress, state: BtcHistoryCount, signal?: AbortSignal) {
  state.complete = false
  state.gap = undefined
  const page = await historyPage(run, `/address/${u.address}/txs`, signal)
  dropUnconfirmed(run, u.ref)
  const confirmed = page.filter((t) => t.status.confirmed)
  const seen = new Set(confirmed.map((t) => t.txid))
  if (!applyTxs(run, page)) return
  let end: PageEnd = 'end'
  if (confirmed.length >= 25) {
    state.cursor = confirmed.at(-1)?.txid
    end = await olderPages(run, u, state, state.cursor as string, 'cursor', undefined, seen, signal)
  }
  if (end === 'capped') return
  for (const e of confirmedTouching(run.events.values(), u.ref)) {
    if (!seen.has(e.txid)) run.events.delete(e.txid)
  }
  state.cursor = undefined
  state.complete = true
}

/**
 * Um endereço: concluído e sem mudança custa zero consultas; com mudança, só
 * páginas novas até reencontrar o conhecido; incompleto retoma do cursor (e
 * da lacuna, se uma busca de páginas novas parou no meio). Forçado, ou sem
 * cache aproveitável, busca inteiro. Contagem que não bate no fim ganha uma
 * busca inteira de conserto, uma vez: servidor divergente depois disso fica
 * parcial dito, sem laço de rebusca a cada atualização.
 */
async function syncAddress(run: HistoryRun, u: UsedAddress, force: boolean, signal?: AbortSignal) {
  const state = run.counts.get(u.ref) as BtcHistoryCount
  const prev = { ...state }
  const knownBefore = new Set(confirmedTouching(run.events.values(), u.ref).map((e) => e.txid))
  const completeBefore = addressComplete(prev, knownBefore.size)
  const changed = prev.chain !== u.chain || prev.mempool !== u.mempool
  Object.assign(state, { chain: u.chain, mempool: u.mempool, chainSats: u.chainSats, mempoolSats: u.mempoolSats })
  if (u.mempool === 0) dropUnconfirmed(run, u.ref)
  if (!force && completeBefore && !needsHistoryFetch(prev, u.chain, u.mempool, false)) {
    state.complete = true
    return
  }
  // Cofre antigo truncado: o cursor é o confirmado mais velho já guardado.
  if (!state.cursor && !completeBefore && knownBefore.size) {
    state.cursor = confirmedTouching(run.events.values(), u.ref)
      .sort((a, b) => (a.blockHeight ?? Infinity) - (b.blockHeight ?? Infinity) || (a.time ?? 0) - (b.time ?? 0))[0]?.txid
  }
  if (force || knownBefore.size === 0 || (!completeBefore && !state.cursor && !state.gap)) {
    await fullAddress(run, u, state, signal)
    return
  }

  state.complete = false
  if (changed || u.mempool > 0) {
    const page = await historyPage(run, `/address/${u.address}/txs`, signal)
    dropUnconfirmed(run, u.ref)
    const confirmed = page.filter((t) => t.status.confirmed)
    if (!applyTxs(run, page)) return
    if (confirmed.length < 25) {
      state.cursor = undefined
      state.gap = undefined
    } else if (!confirmed.some((t) => knownBefore.has(t.txid))) {
      state.gap = confirmed.at(-1)?.txid
      const end = await olderPages(run, u, state, state.gap as string, 'gap', knownBefore, undefined, signal)
      if (end === 'capped') return
      state.gap = undefined
      if (end === 'end') state.cursor = undefined
    }
  }
  if (state.gap) {
    const known = new Set(confirmedTouching(run.events.values(), u.ref).map((e) => e.txid))
    const end = await olderPages(run, u, state, state.gap, 'gap', known, undefined, signal)
    if (end === 'capped') return
    state.gap = undefined
    if (end === 'end') state.cursor = undefined
  }
  if (state.cursor) {
    const end = await olderPages(run, u, state, state.cursor, 'cursor', undefined, undefined, signal)
    if (end === 'capped') return
    state.cursor = undefined
  }
  state.complete = true
  if (confirmedTouching(run.events.values(), u.ref).length !== u.chain) {
    await fullAddress(run, u, state, signal)
  }
}

/** O histórico só vale para a origem e o tipo que o geraram. */
export function usableHistory(
  cache: BtcHistoryCache | undefined,
  source: string,
  script: Exclude<ScriptType, 'auto'> | undefined,
): BtcHistoryCache | undefined {
  return cache && cache.source === source.trim() && cache.script === script ? cache : undefined
}

/**
 * Histórico é o melhor esforço, mas o progresso é de verdade: falha, limite
 * do servidor, teto do cofre e até o cancelar devolvem o que já entrou, com
 * cursor e lacuna onde pararam, para a próxima atualização retomar em vez de
 * começar do zero. Cache bom nunca é apagado por falha; o erro volta junto
 * para a tela dizer, em vez de cache velho passar por novo.
 */
async function updateHistory(
  used: UsedAddress[],
  cached: BtcHistoryCache | undefined,
  force: boolean,
  source: string,
  script: Exclude<ScriptType, 'auto'> | undefined,
  signal?: AbortSignal,
  onProgress?: (known: number, total: number) => void,
): Promise<{ history: BtcHistoryCache; error?: string }> {
  const run: HistoryRun = {
    events: new Map((used.length ? (cached?.events ?? []) : []).map((e) => [e.txid, e])),
    // Endereço que a rodada não alcançar (cancelamento) fica com o estado
    // antigo inteiro; novo nasce incompleto, com as contagens de agora.
    counts: new Map(
      used.map((u) => [
        u.ref,
        { ...(cached?.counts.find((c) => c.ref === u.ref) ?? { ref: u.ref, chain: u.chain, mempool: u.mempool, complete: false }) },
      ]),
    ),
    wallet: new Map(used.map((u) => [u.address.toLowerCase(), u.ref])),
    capped: false,
    requests: 0,
    onProgress,
  }
  let error: string | undefined
  try {
    for (const u of used) {
      await syncAddress(run, u, force, signal)
      if (run.capped) break
    }
  } catch (e) {
    // Cancelar não é erro do ativo: o parcial fica e a tela já sabe que parou.
    if (!isAbortError(e) && !signal?.aborted) error = e instanceof Error ? e.message : 'Falha ao buscar o histórico'
  }
  if (run.capped) {
    error = `Histórico grande demais para o cofre (${MAX_HISTORY_EVENTS.toLocaleString('pt-BR')} movimentos). O que coube ficou, marcado parcial.`
  }
  return {
    history: {
      source: source.trim(),
      script,
      counts: used.map((u) => run.counts.get(u.ref) as BtcHistoryCount),
      events: [...run.events.values()].sort(
        (a, b) => (a.time ?? Infinity) - (b.time ?? Infinity) || a.txid.localeCompare(b.txid),
      ),
      capped: run.capped || undefined,
    },
    error,
  }
}

export interface BtcFetchOptions {
  cache?: BtcScanCache
  history?: BtcHistoryCache
  forceFullScan?: boolean
  signal?: AbortSignal
  /** Endereços consultados até aqui, para a tela mostrar progresso. */
  onProgress?: (scanned: number) => void
  /** Confirmados conhecidos de quantos o servidor diz, durante o histórico. */
  onHistoryProgress?: (known: number, total: number) => void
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
    const used = r.used ? [{ ref: 'endereco', address: spec.address, chain: r.chainTx, mempool: r.mempoolTx, chainSats: r.chainSats, mempoolSats: r.mempoolSats }] : []
    const history = await updateHistory(
      used, usableHistory(options.history, input, undefined), !!options.forceFullScan, input, undefined, options.signal, options.onHistoryProgress,
    )
    return { btc: r.balance / 1e8, addressCount: 1, scanCache: undefined, txHistory: history.history, historyError: history.error }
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
  // Semanal completa é dos endereços; histórico só refaz inteiro se forçado.
  const history = await updateHistory(
    usedAddresses, usableHistory(options.history, input, spec.script), !!options.forceFullScan, input, spec.script, options.signal, options.onHistoryProgress,
  )
  if (sats > MAX_SATS) throw new Error(BTC_INVALID)
  return { btc: sats / 1e8, addressCount: count, scanCache, txHistory: history.history, historyError: history.error }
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
