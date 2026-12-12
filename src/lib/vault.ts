/**
 * Persistência do cofre: somente o blob cifrado é gravado no localStorage.
 */
import { MIN_PASSWORD_LENGTH, PBKDF2_ITERATIONS, createSession, decryptJson, encryptJson, isEncryptedBlob, type CryptoSession, type EncryptedBlob } from './crypto'
import { MAX_LIQUID_LINKS, MAX_PURCHASES } from './liquid'
import { MAX_TOPUP_REASON, MAX_TOPUPS } from './lightning'
import { isCommonPassword } from './passwords'
import { emptyVault, type Asset, type BtcHistoryCache, type BtcScanCache, type LbtcPurchase, type LightningTopUp, type LiquidLink, type PriceHistory, type Prices, type Snapshot, type TxLabel, type VaultData } from './types'

const STORAGE_KEY = 'carteira.vault.v1'

export function readStoredBlob(): EncryptedBlob | null {
  const raw = localStorage.getItem(STORAGE_KEY)
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw)
    return isEncryptedBlob(parsed) ? parsed : null
  } catch {
    return null
  }
}

export const readRaw = () => localStorage.getItem(STORAGE_KEY)

/** 'corrupt' = há algo salvo que não conseguimos ler. Nunca gravar por cima. */
export function vaultState(): 'empty' | 'ok' | 'corrupt' {
  if (readRaw() === null) return 'empty'
  return readStoredBlob() ? 'ok' : 'corrupt'
}

/**
 * A única porta de cifra do cofre: os dados passam pela mesma validação da
 * abertura antes de virar blob, e é o resultado validado que é cifrado.
 * O que a abertura recusaria não é gravado nem vira backup; quem chama
 * mantém o cofre anterior e avisa. Cache torto continua sendo descartado
 * pelo normalize, como na abertura, em vez de trancar ninguém.
 */
export async function encryptVault(session: CryptoSession, data: VaultData) {
  let valid: VaultData
  try {
    valid = normalize(data)
  } catch {
    throw new Error('Dados fora do formato do cofre. Nada foi gravado.')
  }
  return encryptJson(session, valid)
}

export async function saveVault(session: CryptoSession, data: VaultData) {
  const blob = await encryptVault(session, data)
  localStorage.setItem(STORAGE_KEY, JSON.stringify(blob))
  return blob
}

export async function unlockBlob(password: string, blob: EncryptedBlob) {
  const { session, value } = await decryptJson<VaultData>(password, blob)
  return { session, data: normalize(value) }
}

/**
 * O que aconteceu com a tentativa de upgrade: 'current' = já estava no
 * padrão atual, nada a fazer; 'upgraded' = recifrou e gravou;
 * 'failed' = tentou e falhou, o cofre antigo continua valendo.
 * Falhar em silêncio escondia o elo fraco — quem chama avisa.
 */
export type UpgradeStatus = 'current' | 'upgraded' | 'failed'

/**
 * Recifra um cofre antigo com mais iterações. Só grava depois de confirmar que o novo abre;
 * qualquer falha mantém o cofre antigo.
 */
export async function upgradeVault(password: string, session: CryptoSession, data: VaultData): Promise<{ session: CryptoSession; status: UpgradeStatus }> {
  if (session.iterations >= PBKDF2_ITERATIONS) return { session, status: 'current' }
  try {
    const next = await createSession(password)
    const blob = await encryptVault(next, data)
    await decryptJson(password, blob)
    writeBlob(blob)
    return { session: next, status: 'upgraded' }
  } catch {
    return { session, status: 'failed' }
  }
}

/**
 * Troca a senha: confere a senha atual abrindo o cofre gravado, recifra os
 * dados mais recentes com salt novo e só grava depois de confirmar que o
 * blob novo abre com a senha nova. Qualquer falha mantém o cofre antigo.
 * Quem chama deve serializar com a fila de gravação (ver App).
 */
export async function changeVaultPassword(currentPassword: string, newPassword: string, data: VaultData): Promise<CryptoSession> {
  if (newPassword.length < MIN_PASSWORD_LENGTH) throw new Error(`Use pelo menos ${MIN_PASSWORD_LENGTH} caracteres.`)
  if (isCommonPassword(newPassword)) throw new Error('Senha muito comum. Escolha outra senha.')
  const stored = readStoredBlob()
  if (!stored) throw new Error('Cofre não encontrado neste aparelho. Nada foi alterado.')
  // Senha atual errada lança aqui, antes de qualquer gravação.
  await unlockBlob(currentPassword, stored)
  const next = await createSession(newPassword)
  const blob = await encryptVault(next, data)
  await unlockBlob(newPassword, blob)
  writeBlob(blob)
  return next
}

/**
 * Persiste um restore: recifra backup antigo com mais iterações; sem
 * upgrade, grava o blob do backup. Só grava depois de confirmar que o
 * novo abre (upgradeVault); falha no upgrade mantém o blob antigo.
 * Quem chama decide a sessão em memória — aqui só o disco muda.
 */
export async function restoreBlob(password: string, session: CryptoSession, data: VaultData, blob: EncryptedBlob): Promise<CryptoSession> {
  const { session: next, status } = await upgradeVault(password, session, data)
  if (status !== 'upgraded') writeBlob(blob)
  return next
}

/**
 * O dia da atividade mais recente dentro de um cofre: o último snapshot
 * ou a última atualização de ativo. É a "data do backup" que o diálogo
 * de restore mostra — o backup em si não guarda quando foi gerado.
 */
export function latestActivityDay(data: VaultData): string | undefined {
  const days: string[] = []
  for (const s of data.snapshots) days.push(s.date)
  for (const a of data.assets) {
    if (a.updatedAt && /^\d{4}-\d{2}-\d{2}/.test(a.updatedAt)) days.push(a.updatedAt.slice(0, 10))
  }
  return days.length ? days.sort().at(-1) : undefined
}

export function writeBlob(blob: EncryptedBlob) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(blob))
}

export function wipeVault() {
  localStorage.removeItem(STORAGE_KEY)
}

const invalid = (): never => {
  throw new Error('Backup com dados inválidos. Nada foi alterado.')
}

const isRecord = (x: unknown): x is Record<string, unknown> =>
  !!x && typeof x === 'object' && !Array.isArray(x)

const num = (x: unknown, max: number): x is number =>
  typeof x === 'number' && Number.isFinite(x) && x >= 0 && x <= max

const str = (x: unknown, max: number): x is string => typeof x === 'string' && x.length <= max

/** Data/hora ISO como o app grava; campo opcional inválido é descartado. */
const timestamp = (x: unknown): string | undefined =>
  str(x, 64) && Number.isFinite(Date.parse(x)) ? x : undefined

/** YYYY-MM-DD de verdade (rejeita 2026-02-31). */
function isDay(x: unknown): x is string {
  if (typeof x !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(x)) return false
  const d = new Date(`${x}T00:00:00Z`)
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === x
}

const KINDS = ['btc-onchain', 'usdc-base', 'lbtc', 'lightning', 'depix']
const SCRIPTS = ['auto', 'pkh', 'sh-wpkh', 'wpkh', 'tr']

/**
 * Cache de varredura é cache, não o cofre: torto, ele é descartado e a
 * próxima atualização varre tudo de novo, em vez de trancar o usuário fora.
 * Só índices entram; qualquer inconsistência derruba o cache inteiro.
 */
function validScanCache(x: unknown): BtcScanCache | undefined {
  if (!isRecord(x) || !str(x.source, 2000) || !x.source) return undefined
  if (!SCRIPTS.includes(x.script as string) || x.script === 'auto') return undefined
  const fullScanAt = timestamp(x.fullScanAt)
  if (!fullScanAt || !Array.isArray(x.chains) || x.chains.length < 1 || x.chains.length > 2) return undefined
  const index = (n: unknown): n is number => Number.isInteger(n) && num(n, 1_000_000)
  const chains: BtcScanCache['chains'] = []
  for (const c of x.chains) {
    if (!isRecord(c) || !Array.isArray(c.prefix) || c.prefix.length > 1 || !c.prefix.every(index)) return undefined
    if (!Array.isArray(c.used) || c.used.length > 10_000 || !c.used.every(index)) return undefined
    const used = c.used as number[]
    if (used.some((n, i) => i > 0 && n <= used[i - 1])) return undefined
    if (c.highestUsed !== (used.at(-1) ?? -1)) return undefined
    chains.push({ prefix: c.prefix as number[], used, highestUsed: c.highestUsed })
  }
  if (new Set(chains.map((c) => c.prefix.join('/'))).size !== chains.length) return undefined
  return { source: x.source, script: x.script as BtcScanCache['script'], chains, fullScanAt }
}


/**
 * Histórico também é cache: torto, é descartado e refeito. Só txid,
 * valores em sats e índices entram, com tetos e sem endereço nenhum.
 */
function validTxHistory(x: unknown): BtcHistoryCache | undefined {
  if (!isRecord(x) || !str(x.source, 2000) || !x.source) return undefined
  if (x.script !== undefined && (!SCRIPTS.includes(x.script as string) || x.script === 'auto')) return undefined
  if (!Array.isArray(x.counts) || x.counts.length > 20_000) return undefined
  if (!Array.isArray(x.events) || x.events.length > 20_000) return undefined
  const int = (n: unknown, max: number): n is number => Number.isInteger(n) && num(n, max)
  const ref = (r: unknown): r is string => typeof r === 'string' && /^(endereco|\d*\/\d+)$/.test(r)
  const counts: BtcHistoryCache['counts'] = []
  const txid = (t: unknown): t is string => typeof t === 'string' && /^[0-9a-f]{64}$/.test(t)
  for (const c of x.counts) {
    if (!isRecord(c) || !ref(c.ref) || !int(c.chain, 1e6) || !int(c.mempool, 1e6)) return undefined
    // Aditivos: cofre antigo não tem; presente e torto derruba o cache, como o resto.
    if (c.chainSats !== undefined && !int(c.chainSats, 2.1e15)) return undefined
    if (c.mempoolSats !== undefined && (!Number.isInteger(c.mempoolSats) || Math.abs(c.mempoolSats as number) > 2.1e15)) return undefined
    if (c.complete !== undefined && typeof c.complete !== 'boolean') return undefined
    if ((c.cursor !== undefined && !txid(c.cursor)) || (c.gap !== undefined && !txid(c.gap))) return undefined
    counts.push({
      ref: c.ref, chain: c.chain, mempool: c.mempool,
      chainSats: c.chainSats as number | undefined, mempoolSats: c.mempoolSats as number | undefined,
      complete: c.complete as boolean | undefined, cursor: c.cursor as string | undefined,
      gap: c.gap as string | undefined,
    })
  }
  if (x.capped !== undefined && typeof x.capped !== 'boolean') return undefined
  if (new Set(counts.map((c) => c.ref)).size !== counts.length) return undefined
  const events: BtcHistoryCache['events'] = []
  for (const e of x.events) {
    if (!isRecord(e) || typeof e.txid !== 'string' || !/^[0-9a-f]{64}$/.test(e.txid)) return undefined
    if (!['receive', 'send', 'self', 'mixed'].includes(e.kind as string)) return undefined
    if (!int(e.inSats, 2.1e15) || !int(e.outSats, 2.1e15)) return undefined
    // Taxa de evento é legado: evento antigo traz, novo não grava.
    // Torto, derruba o cache; ausente ou válido, o normalize descarta.
    if (e.feeSats !== undefined && !int(e.feeSats, 2.1e15)) return undefined
    if (e.netSats !== e.inSats - e.outSats || typeof e.confirmed !== 'boolean') return undefined
    if (e.blockHeight !== undefined && !int(e.blockHeight, 1e8)) return undefined
    if (e.time !== undefined && !int(e.time, 1e11)) return undefined
    if (e.marketUsd !== undefined && (!num(e.marketUsd, 1e12) || e.marketUsd <= 0)) return undefined
    if (e.marketTime !== undefined && !int(e.marketTime, 1e11)) return undefined
    if ((e.marketUsd === undefined) !== (e.marketTime === undefined)) return undefined
    if (!Array.isArray(e.refs) || !e.refs.length || e.refs.length > 1000 || !e.refs.every(ref)) return undefined
    events.push({
      txid: e.txid, kind: e.kind as BtcHistoryCache['events'][number]['kind'],
      netSats: e.netSats, inSats: e.inSats, outSats: e.outSats,
      confirmed: e.confirmed, blockHeight: e.blockHeight as number | undefined,
      time: e.time as number | undefined, refs: e.refs as string[],
      marketUsd: e.marketUsd as number | undefined, marketTime: e.marketTime as number | undefined,
    })
  }
  if (new Set(events.map((e) => e.txid)).size !== events.length) return undefined
  return { source: x.source, script: x.script as BtcHistoryCache['script'], counts, events, capped: x.capped as boolean | undefined }
}

/**
 * Correções de preço são dado do usuário: entrada torta é descartada uma a
 * uma, nunca tranca o cofre nem apaga as correções boas.
 */
function validTxPrices(x: unknown): Asset['txPrices'] {
  if (!Array.isArray(x)) return undefined
  const out: { txid: string; brl?: number; usd?: number }[] = []
  const seen = new Set<string>()
  for (const c of x.slice(0, 20_000)) {
    if (!isRecord(c) || typeof c.txid !== 'string' || !/^[0-9a-f]{64}$/.test(c.txid)) continue
    const brl = num(c.brl, 1e12) && c.brl > 0 ? c.brl : undefined
    const usd = num(c.usd, 1e12) && c.usd > 0 ? c.usd : undefined
    if ((brl === undefined && usd === undefined) || seen.has(c.txid)) continue
    seen.add(c.txid)
    out.push({ txid: c.txid, ...(brl !== undefined && { brl }), ...(usd !== undefined && { usd }) })
  }
  return out.length ? out : undefined
}

/**
 * Compras de L-BTC são registro do usuário: entrada torta é descartada uma
 * a uma, nunca tranca o cofre nem apaga as compras boas. Desde a remoção
 * do L/P, a compra nova não guarda preço: `usdPerBtc` só existe
 * em compras antigas. A data é opcional: compra sem data conhecida fica sem data, e
 * data torta derruba só o registro.
 */
function validPurchases(x: unknown): Asset['purchases'] {
  if (!Array.isArray(x)) return undefined
  const out: LbtcPurchase[] = []
  for (const p of x.slice(0, MAX_PURCHASES)) {
    if (!isRecord(p) || (p.date !== undefined && !isDay(p.date))) continue
    if (!Number.isInteger(p.sats) || !num(p.sats, 2.1e15) || p.sats <= 0) continue
    const depix = p.depix === undefined ? undefined : num(p.depix, 1e15) && (p.depix as number) > 0 ? (p.depix as number) : undefined
    if (p.depix !== undefined && depix === undefined) continue
    const price = p.usdPerBtc === undefined ? undefined : num(p.usdPerBtc, 1e12) && (p.usdPerBtc as number) > 0 ? (p.usdPerBtc as number) : undefined
    if (p.usdPerBtc !== undefined && price === undefined) continue
    // O que restou do lote: inteiro de 0 até o que entrou. Torto, o campo
    // cai e o lote volta inteiro — o registro da compra não cai junto.
    const remaining =
      p.remainingSats === undefined
        ? undefined
        : Number.isInteger(p.remainingSats) && num(p.remainingSats, 2.1e15) && (p.remainingSats as number) >= 0 && (p.remainingSats as number) <= p.sats
          ? (p.remainingSats as number)
          : undefined
    out.push({ ...(isDay(p.date) ? { date: p.date as string } : {}), sats: p.sats, ...(depix !== undefined ? { depix } : {}), ...(price !== undefined ? { usdPerBtc: price } : {}), ...(remaining !== undefined ? { remainingSats: remaining } : {}) })
  }
  return out.length ? out : undefined
}

/**
 * Rótulos manuais são dado do usuário: entrada torta é descartada uma a
 * uma, nunca tranca o cofre nem apaga os rótulos bons. Sem duplicata de
 * txid — a primeira ocorrência vence, como nas correções de preço.
 */
function validTxLabels(x: unknown): Asset['txLabels'] {
  if (!Array.isArray(x)) return undefined
  const out: { txid: string; label: TxLabel }[] = []
  const seen = new Set<string>()
  for (const c of x.slice(0, 20_000)) {
    if (!isRecord(c) || typeof c.txid !== 'string' || !/^[0-9a-f]{64}$/.test(c.txid)) continue
    if (!['buy', 'own', 'received'].includes(c.label as string) || seen.has(c.txid)) continue
    seen.add(c.txid)
    out.push({ txid: c.txid, label: c.label as TxLabel })
  }
  return out.length ? out : undefined
}

/**
 * Transferências ligadas são registro do usuário: entrada torta é
 * descartada uma a uma, nunca tranca o cofre nem apaga as boas. A taxa
 * é a diferença entre o que saiu e o que chegou, então é menor que o
 * que saiu; um link sem taxa é saída sem taxa, não erro.
 */
function validLiquidLinks(x: unknown): Asset['liquidLinks'] {
  if (!Array.isArray(x)) return undefined
  const out: LiquidLink[] = []
  const seen = new Set<string>()
  for (const l of x.slice(0, MAX_LIQUID_LINKS)) {
    if (!isRecord(l) || typeof l.txid !== 'string' || !/^[0-9a-f]{64}$/.test(l.txid)) continue
    if (typeof l.lbtcId !== 'string' || !l.lbtcId || seen.has(l.txid)) continue
    if (!isDay(l.date)) continue
    if (!Number.isInteger(l.sats) || !num(l.sats, 2.1e15) || l.sats <= 0) continue
    if (!Number.isInteger(l.feeSats) || !num(l.feeSats, 2.1e15) || l.feeSats < 0 || l.feeSats >= l.sats) continue
    // Custo só em link antigo; quando vem, tem de ser positivo.
    if (l.usdPerBtc !== undefined && (!num(l.usdPerBtc, 1e12) || (l.usdPerBtc as number) <= 0)) continue
    seen.add(l.txid)
    out.push({
      txid: l.txid,
      lbtcId: l.lbtcId,
      sats: l.sats,
      feeSats: l.feeSats,
      ...(l.usdPerBtc !== undefined ? { usdPerBtc: l.usdPerBtc as number } : {}),
      date: l.date,
    })
  }
  return out.length ? out : undefined
}

/**
 * Recargas de Lightning são registro do usuário: entrada torta é
 * descartada uma a uma, nunca tranca o cofre nem apaga as boas. A data
 * é opcional — recarga sem data conhecida fica sem data, e data torta
 * derruba só o registro. Motivo é texto curto: longo demais é aparado,
 * tipo errado derruba o registro.
 */
function validTopUps(x: unknown): Asset['topUps'] {
  if (!Array.isArray(x)) return undefined
  const out: LightningTopUp[] = []
  for (const t of x.slice(0, MAX_TOPUPS)) {
    if (!isRecord(t) || (t.date !== undefined && !isDay(t.date))) continue
    if (!Number.isInteger(t.sats) || !num(t.sats, 2.1e15) || t.sats <= 0) continue
    if (t.reason !== undefined && typeof t.reason !== 'string') continue
    const reason = typeof t.reason === 'string' ? t.reason.trim().slice(0, MAX_TOPUP_REASON) : ''
    out.push({ ...(isDay(t.date) ? { date: t.date as string } : {}), sats: t.sats, ...(reason ? { reason } : {}) })
  }
  return out.length ? out : undefined
}

function validAsset(x: unknown): Asset {
  if (!isRecord(x)) return invalid()
  if (!str(x.id, 200) || !x.id || !KINDS.includes(x.kind as string) || !str(x.label, 500)) return invalid()
  if (!num(x.quantity, 1e15)) return invalid()
  if (x.avgPriceUsd !== undefined && (!num(x.avgPriceUsd, 1e12) || x.avgPriceUsd <= 0)) return invalid()
  if (x.source !== undefined && !str(x.source, 2000)) return invalid()
  if (x.scriptType !== undefined && !SCRIPTS.includes(x.scriptType as string)) return invalid()
  if (x.error !== undefined && !str(x.error, 2000)) return invalid()
  if (x.addressCount !== undefined && (!Number.isInteger(x.addressCount) || !num(x.addressCount, 1e6))) return invalid()
  return {
    id: x.id,
    kind: x.kind as Asset['kind'],
    label: x.label,
    source: x.source as string | undefined,
    scriptType: x.scriptType as Asset['scriptType'],
    quantity: x.quantity,
    avgPriceUsd: x.avgPriceUsd as number | undefined,
    updatedAt: timestamp(x.updatedAt),
    error: x.error as string | undefined,
    addressCount: x.addressCount as number | undefined,
    scanCache: x.kind === 'btc-onchain' ? validScanCache(x.scanCache) : undefined,
    txHistory: x.kind === 'btc-onchain' ? validTxHistory(x.txHistory) : undefined,
    txPrices: x.kind === 'btc-onchain' ? validTxPrices(x.txPrices) : undefined,
    // Aditivo: cofre antigo não tem; só on-chain corrige classificação.
    txLabels: x.kind === 'btc-onchain' ? validTxLabels(x.txLabels) : undefined,
    // Aditivo: cofre antigo não tem; só L-BTC registra compra.
    purchases: x.kind === 'lbtc' ? validPurchases(x.purchases) : undefined,
    // Aditivo: cofre antigo não tem; só Lightning registra recarga.
    topUps: x.kind === 'lightning' ? validTopUps(x.topUps) : undefined,
    // Aditivo: cofre antigo não tem; só on-chain marca vinda do Liquid.
    liquidLinks: x.kind === 'btc-onchain' ? validLiquidLinks(x.liquidLinks) : undefined,
  }
}

/**
 * Composição do snapshot: entrada torta é descartada uma a uma, como os
 * rótulos — nunca tranca o cofre nem apaga o registro. Sem entrada válida,
 * o campo some e o registro volta a ser "sem composição".
 */
function validSnapshotComposition(x: unknown): Snapshot['byAsset'] {
  if (!Array.isArray(x)) return undefined
  const out: { id: string; btcSats: number }[] = []
  const seen = new Set<string>()
  for (const e of x.slice(0, 1000)) {
    if (!isRecord(e) || typeof e.id !== 'string' || e.id.length === 0 || e.id.length > 100) continue
    if (!num(e.btcSats, 1e18) || seen.has(e.id)) continue
    seen.add(e.id)
    out.push({ id: e.id, btcSats: e.btcSats as number })
  }
  return out.length ? out : undefined
}

function validSnapshot(x: unknown): Snapshot {
  if (!isRecord(x) || !isDay(x.date)) return invalid()
  if (!num(x.usd, 1e15) || !num(x.sats, 1e18)) return invalid()
  if (x.brl !== undefined && !num(x.brl, 1e15)) return invalid()
  if (x.btcSats !== undefined && !num(x.btcSats, 1e18)) return invalid()
  const byAsset = validSnapshotComposition(x.byAsset)
  return { date: x.date, ...(x.brl !== undefined && { brl: x.brl }), usd: x.usd, sats: x.sats, btcSats: x.btcSats as number | undefined, ...(byAsset !== undefined && { byAsset }) }
}

/**
 * Preços e histórico são cache de rede, não o cofre: se vierem tortos
 * (ex.: uma resposta antiga da CoinGecko sem USD), são descartados e
 * buscados de novo, em vez de trancar o usuário fora dos próprios dados.
 */
function validPrices(x: unknown): Prices | undefined {
  if (!isRecord(x)) return undefined
  const pair = (p: unknown) =>
    isRecord(p) && num(p.brl, 1e12) && p.brl > 0 && num(p.usd, 1e12) && p.usd > 0
      ? { brl: p.brl, usd: p.usd }
      : undefined
  const btc = pair(x.btc)
  const usdc = pair(x.usdc)
  const updatedAt = timestamp(x.updatedAt)
  return btc && usdc && updatedAt ? { btc, usdc, updatedAt } : undefined
}

function validHistory(x: unknown): PriceHistory | undefined {
  if (!isRecord(x)) return undefined
  const series = (a: unknown, max = 1000): [string, number][] | undefined => {
    if (!Array.isArray(a) || a.length > max) return undefined
    const out: [string, number][] = []
    for (const p of a) {
      if (!Array.isArray(p) || p.length !== 2 || !isDay(p[0]) || !num(p[1], 1e12) || p[1] <= 0) return undefined
      out.push([p[0], p[1]])
    }
    return out
  }
  // As séries acumulam anos no cache. Cofre de antes da moeda única não tem
  // btcUsd: abre com ela vazia e a próxima atualização busca.
  // Um ponto por dia desde 2010, com folga de décadas sem cortar o passado.
  const btcUsd = series(x.btcUsd ?? [], 10_000)
  const usdcBrl = series(x.usdcBrl, 5000)
  const fetchedAt = timestamp(x.fetchedAt)
  return btcUsd && usdcBrl && fetchedAt
    ? { fetchedAt, btcFetchedAt: timestamp(x.btcFetchedAt), btcUsd, usdcBrl }
    : undefined
}

/**
 * Completa campos ausentes e valida o que veio do disco ou de um backup.
 * Cofres antigos (sem meta, sem atraso, sem btcSats) continuam abrindo;
 * campos desconhecidos são descartados, não carregados adiante. Dado
 * central inválido gera erro em vez de virar cofre vazio ou quebrar a tela.
 */
export function normalize(v: unknown): VaultData {
  if (!isRecord(v) || !Array.isArray(v.assets) || (v.version !== undefined && v.version !== 1)) {
    throw new Error('Formato de dados não reconhecido. Nada foi alterado.')
  }
  if (v.assets.length > 1000) return invalid()
  const assets = v.assets.map(validAsset)
  if (new Set(assets.map((a) => a.id)).size !== assets.length) return invalid()

  if (v.snapshots !== undefined && (!Array.isArray(v.snapshots) || v.snapshots.length > 10_000)) return invalid()
  const snapshots = (v.snapshots ?? []).map(validSnapshot)

  // Costura dos registros antigos: o btcSats já gravado inclui Lightning.
  // Com a definição nova (só o guardado), o Lightning sai da composição e
  // o btcSats é recomputado onde há byAsset — só os registros pós-PR F têm
  // composição. Sem byAsset não há como separar: o registro fica como está
  // e o mês diz "sem detalhe por carteira". Idempotente: na segunda vez não
  // há mais Lightning na composição e nada muda.
  const lightningIds = new Set(assets.filter((a) => a.kind === 'lightning').map((a) => a.id))
  const stitched = snapshots.map((s) => {
    if (!s.byAsset) return s
    const kept = s.byAsset.filter((e) => !lightningIds.has(e.id))
    if (kept.length === s.byAsset.length) return s
    const { byAsset: _dropped, ...rest } = s
    return {
      ...rest,
      ...(kept.length ? { byAsset: kept } : {}),
      ...(s.btcSats !== undefined ? { btcSats: kept.reduce((n, e) => n + e.btcSats, 0) } : {}),
    }
  })

  if (v.settings !== undefined && !isRecord(v.settings)) return invalid()
  const s = (v.settings ?? {}) as Record<string, unknown>
  if (s.hideBalances !== undefined && typeof s.hideBalances !== 'boolean') return invalid()
  if (s.goalSats !== undefined && (!num(s.goalSats, 1e18) || s.goalSats <= 0)) return invalid()
  // Só os atrasos que a tela oferece; um backup não deixa o cofre aberto por horas.
  if (s.lockDelayMin !== undefined && ![0, 1, 5, 15].includes(s.lockDelayMin as number)) return invalid()
  if (s.manualRefreshOnly !== undefined && typeof s.manualRefreshOnly !== 'boolean') return invalid()

  const base = emptyVault()
  return {
    version: 1,
    assets,
    snapshots: stitched,
    prices: validPrices(v.prices),
    history: validHistory(v.history),
    settings: {
      hideBalances: (s.hideBalances as boolean | undefined) ?? base.settings.hideBalances,
      goalSats: s.goalSats as number | undefined,
      lastBackupAt: timestamp(s.lastBackupAt),
      lockDelayMin: s.lockDelayMin as number | undefined,
      manualRefreshOnly: s.manualRefreshOnly as boolean | undefined,
    },
  }
}
