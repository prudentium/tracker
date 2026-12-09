/**
 * BTC on-chain: aceita endereço único, xpub/ypub/zpub ou descriptor
 * (pkh, sh(wpkh), wpkh, tr). Os endereços são derivados no navegador e os
 * saldos consultados em mempool.space. Nenhuma chave privada é aceita.
 */
import { HDKey } from '@scure/bip32'
import * as btc from '@scure/btc-signer'
import type { ScriptType } from './types'

const ESPLORA = ['https://mempool.space/api', 'https://blockstream.info/api']
const GAP_LIMIT = 20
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

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

const MAX_ATTEMPTS = 6
const REQUEST_TIMEOUT_MS = 8_000
// Sticks to whichever Esplora server last answered so one slow host doesn't stall every request.
let preferredServer = 0

async function fetchAddress(addr: string, attempt = 0): Promise<AddrStats> {
  const serverIndex = (preferredServer + attempt) % ESPLORA.length
  const api = ESPLORA[serverIndex]
  let res: Response
  try {
    res = await fetch(`${api}/address/${addr}`, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
    if (res.ok) preferredServer = serverIndex
  } catch {
    // Esplora servers return 429 without CORS headers, so the browser surfaces it as a network error.
    if (attempt + 1 >= MAX_ATTEMPTS) throw new Error('Servidores BTC indisponíveis ou limitando requisições. Tente de novo em instantes.')
    await sleep(1000 * 2 ** Math.floor(attempt / ESPLORA.length))
    return fetchAddress(addr, attempt + 1)
  }
  if ((res.status === 429 || res.status >= 500) && attempt + 1 < MAX_ATTEMPTS) {
    await sleep(1000 * 2 ** Math.floor(attempt / ESPLORA.length))
    return fetchAddress(addr, attempt + 1)
  }
  if (!res.ok) throw new Error(`Servidor BTC respondeu ${res.status}`)
  const j = await res.json()
  const c = j.chain_stats
  const m = j.mempool_stats
  const sats = c.funded_txo_sum - c.spent_txo_sum + m.funded_txo_sum - m.spent_txo_sum
  return { balance: sats, used: c.tx_count + m.tx_count > 0 }
}

/** Percorre uma cadeia de derivação até encontrar GAP_LIMIT endereços sem uso. */
async function scanChain(spec: XpubSpec, prefix: number[]) {
  let sats = 0
  let scanned = 0
  let unusedStreak = 0
  let index = 0
  while (unusedStreak < GAP_LIMIT) {
    const batch = Array.from({ length: CONCURRENCY }, (_, k) => addressAt(spec, [...prefix, index + k]))
    const results = await Promise.all(batch.map((a) => fetchAddress(a)))
    for (const r of results) {
      sats += r.balance
      unusedStreak = r.used ? 0 : unusedStreak + 1
    }
    scanned += batch.length
    index += CONCURRENCY
    if (unusedStreak < GAP_LIMIT) await sleep(BATCH_DELAY_MS)
  }
  return { sats, scanned }
}

/** Retorna o saldo total em BTC e quantos endereços foram consultados. */
export async function fetchBtcBalance(input: string, scriptType?: ScriptType) {
  const spec = parseBtcSource(input, scriptType)
  if (spec.type === 'address') {
    const r = await fetchAddress(spec.address)
    return { btc: r.balance / 1e8, addressCount: 1 }
  }
  let sats = 0
  let count = 0
  for (const chain of spec.chains) {
    const r = await scanChain(spec, chain)
    sats += r.sats
    count += r.scanned
  }
  return { btc: sats / 1e8, addressCount: count }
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
