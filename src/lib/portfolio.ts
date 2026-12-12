import { fetchUsdcBalance } from './base'
import { addressInSource, fetchBtcBalance, historyCoverage, parseBtcSource, type HistoryCoverage } from './btc'
import { lbtcLots } from './liquid'
import { isAbortError } from './net'
import { toLocalDate } from './format'
import { btcCostBasis, matchMarketPrices, type CostBasis } from './pl'
import { confirmedSats, resolveOwnTxids } from './timeline'
import { btcHistoryDue, fetchHistory, fetchPrices, withCurrentBtcPrice } from './prices'
import type { Asset, AssetKind, PriceHistory, PricePair, Prices, Snapshot, VaultData } from './types'

export const KIND_INFO: Record<
  AssetKind,
  { name: string; unit: string; auto: boolean; btcBased: boolean; hint: string }
> = {
  'btc-onchain': { name: 'BTC on-chain', unit: 'BTC', auto: true, btcBased: true, hint: 'Endereço, xpub/ypub/zpub ou descriptor' },
  'usdc-base': { name: 'USDC (Base)', unit: 'USDC', auto: true, btcBased: false, hint: 'Endereço 0x na rede Base' },
  lbtc: { name: 'L-BTC (Liquid)', unit: 'BTC', auto: false, btcBased: true, hint: 'Quantidade manual' },
  lightning: { name: 'Lightning', unit: 'BTC', auto: false, btcBased: true, hint: 'Quantidade manual' },
  depix: { name: 'DePix', unit: 'DePix', auto: false, btcBased: false, hint: 'Quantidade manual (1 DePix = R$ 1)' },
}

/** Preço unitário do ativo em BRL e USD. DePix é pareado 1:1 com o real. */
export function unitPrice(kind: AssetKind, p: Prices): PricePair {
  if (KIND_INFO[kind].btcBased) return p.btc
  if (kind === 'usdc-base') return p.usdc
  const usdPerBrl = p.btc.usd / p.btc.brl
  return { brl: 1, usd: usdPerBrl }
}

export interface AssetValuation {
  asset: Asset
  valueUsd: number
  sats: number
  /** Cobertura conferida do histórico on-chain, quando há cache. */
  coverage?: HistoryCoverage
  /** Líquido sem confirmação, em sats; fora do registro do dia. */
  pendingSats: number
}

/**
 * Valor de um ativo, em dólar: uma régua só. Sem custo, sem L/P: o valor
 * é a quantidade vezes o preço de hoje. Custo já guardado no cofre fica
 * guardado e ignorado aqui, nunca apagado em silêncio — ele só alimenta
 * a linha do médio aprox. (ver btcAverage), nunca a tela de valores.
 */
export function valueAsset(asset: Asset, prices?: Prices): AssetValuation {
  const price = prices ? unitPrice(asset.kind, prices) : { brl: 0, usd: 0 }
  const valueUsd = asset.quantity * price.usd
  const sats = prices && prices.btc.usd > 0 ? (valueUsd / prices.btc.usd) * 1e8 : 0
  return {
    asset,
    valueUsd,
    sats,
    coverage: asset.kind === 'btc-onchain' ? historyCoverage(asset.txHistory) : undefined,
    pendingSats: (asset.txHistory?.counts ?? []).reduce((n, c) => n + (c.mempoolSats ?? 0), 0),
  }
}

/**
 * A definição única do que é patrimônio: BTC on-chain e L-BTC, o guardado.
 * Lightning é dinheiro para gastar e fica fora do total, da alocação, do
 * registro do dia, do Acúmulo, das metas e do médio aprox. — e o gráfico
 * de sats nunca o somou. Uma só definição, usada em todo lugar onde o app
 * soma: total, alocação, registro do dia e meta. O saldo do Lightning
 * continua existindo como ativo, e o cartão "Para gastar" mostra o valor
 * dele à parte.
 */
export const isGuardedKind = (kind: AssetKind) => kind === 'btc-onchain' || kind === 'lbtc'

export function totals(vals: AssetValuation[]) {
  // Só o guardado: Lightning é para gastar e não entra no total.
  const guarded = vals.filter((v) => v.asset.kind !== 'lightning')
  return guarded.reduce(
    (acc, v) => ({
      usd: acc.usd + v.valueUsd,
      sats: acc.sats + v.sats,
    }),
    { usd: 0, sats: 0 },
  )
}

export interface BtcAverage {
  /** Custo médio por BTC, em dólar: referência aproximada, não preço pago. */
  priceUsd: number
  /** Sats de BTC com saldo mas sem custo conhecido; fora da linha. */
  unknownSats: number
  /** Sats de BTC com custo conhecido, que pesam na linha. */
  knownSats: number
}

/** Dois mapas de custo por txid iguais, entrada por entrada. */
const sameCostMap = (a: Map<string, number>, b: Map<string, number>) => {
  if (a.size !== b.size) return false
  for (const [k, v] of a) if (b.get(k) !== v) return false
  return true
}

/**
 * Linha do médio aprox. do gráfico: um só número para todos os BTC
 * guardados com custo conhecido, ponderado pelos sats de cada um. On-chain
 * usa o mercado na entrada (ou a correção manual, ou o custo de um link
 * antigo); L-BTC usa o custo efetivo das compras — guardado, DePix pago
 * com o câmbio do dia, ou mercado no dia — e a abertura derivada do médio
 * guardado. Lightning fica fora por desenho: é para gastar, não tem preço
 * de entrada — nem um médio antigo guardado no cofre pesa na linha.
 * Transferência própria entre carteiras cadastradas carrega o custo da
 * origem: a transferência não muda o custo de quem já era teu, só move os
 * sats de carteira — a linha não mexe com ela, só a taxa desce. Sats sem
 * custo conhecido ficam fora da conta e são ditos no rótulo, nunca
 * inventados. Sem custo nenhum, nada: linha inventada é pior que linha
 * nenhuma. A linha é só referência: não há L/P aqui, nem veredito.
 */
export function btcAverage(assets: Asset[], history?: PriceHistory): BtcAverage | undefined {
  // Transferência própria carrega o custo da origem: primeiro as bases
  // sem custo carregado, depois com ele, até estabilizar — cadeia A→B→C
  // precisa de uma volta por perna. Quatro voltas bastam para as cadeias
  // que existem; sem estabilizar, fica a última (aproximação, como a linha).
  const onchain = assets.filter((a) => a.kind === 'btc-onchain')
  const ownTxids = resolveOwnTxids(assets)
  let originCost = new Map<string, number>()
  let bases = new Map<string, CostBasis>()
  for (let i = 0; i < 4; i++) {
    const next = new Map<string, number>()
    const nextBases = new Map<string, CostBasis>()
    for (const asset of onchain) {
      const basis = btcCostBasis(asset, history?.btcUsd, history?.usdcBrl, { ownTxids, originCost })
      if (!basis) continue
      nextBases.set(asset.id, basis)
      for (const [txid, c] of basis.ownSendCost) if (!next.has(txid)) next.set(txid, c)
    }
    bases = nextBases
    if (sameCostMap(originCost, next)) break
    originCost = next
  }

  let cost = 0
  let known = 0
  let unknown = 0
  for (const asset of assets) {
    const qtySats = Math.round(asset.quantity * 1e8)
    if (qtySats <= 0) continue
    if (asset.kind === 'btc-onchain') {
      const basis = bases.get(asset.id)
      if (!basis) {
        unknown += qtySats
        continue
      }
      cost += basis.costUsd
      known += basis.pricedSats
      unknown += basis.unpricedSats + Math.max(0, qtySats - basis.pricedSats - basis.unpricedSats)
    } else if (asset.kind === 'lbtc') {
      const lots = lbtcLots(asset, history?.btcUsd ?? [], history?.usdcBrl ?? [])
      let lotSats = 0
      for (const lot of lots) {
        lotSats += lot.sats
        if (lot.usdPerBtc !== undefined) {
          cost += (lot.sats / 1e8) * lot.usdPerBtc
          known += lot.sats
        } else {
          unknown += lot.sats
        }
      }
      unknown += Math.max(0, qtySats - lotSats)
    }
    // Lightning fora por desenho (ver o doc da função): nem pesa, nem
    // conta como "sem custo" — dinheiro para gastar não tem preço de
    // entrada, e "sem custo" soaria como falta de dado.
  }
  if (cost <= 0 || known <= 0) return undefined
  return { priceUsd: cost / (known / 1e8), unknownSats: unknown, knownSats: known }
}

/** Separa o guardado (on-chain e L-BTC) do dólar. Lightning é para gastar e fica fora dos dois lados — o cartão "Para gastar" mostra o saldo dele à parte. */
export function breakdown(vals: AssetValuation[]) {
  const btc = vals.filter((v) => isGuardedKind(v.asset.kind))
  const fiat = vals.filter((v) => !KIND_INFO[v.asset.kind].btcBased)
  const sum = (list: AssetValuation[], f: (v: AssetValuation) => number) => list.reduce((s, v) => s + f(v), 0)
  return {
    btc: {
      sats: sum(btc, (v) => v.asset.quantity * 1e8),
      usd: sum(btc, (v) => v.valueUsd),
    },
    fiat: { usd: sum(fiat, (v) => v.valueUsd) },
  }
}

/**
 * Snapshot só de carteira inteira e fresca: preços vindos, nenhum erro e
 * todo ativo automático consultado nesta rodada. Sem isto, ativo ainda sem
 * saldo ou falha parcial vira um registro baixo que depois parece queda.
 */
export function canRecordSnapshot(assets: Asset[], prices: Prices | undefined, errors: string[]): boolean {
  return (
    !!prices &&
    errors.length === 0 &&
    assets.length > 0 &&
    assets.every((a) => !KIND_INFO[a.kind].auto || (!!a.source && !!a.updatedAt && !a.error)) &&
    // Sem confirmação pode sumir ou trocar de txid: registro do dia espera.
    assets.every((a) => !(a.txHistory?.counts ?? []).some((c) => c.mempool > 0))
  )
}

function upsertSnapshot(list: Snapshot[], snap: Snapshot): Snapshot[] {
  const rest = list.filter((s) => s.date !== snap.date)
  return [...rest, snap].sort((a, b) => a.date.localeCompare(b.date)).slice(-400)
}

/**
 * Sats de bitcoin guardado de cada ativo no dia, para a composição do snapshot:
 * on-chain é saldo confirmado, nunca quantidade com mempool. Lightning fica
 * fora: é para gastar, não entra no registro do dia. Só entra quem tem saldo
 * — ativo zerado não é composição, é ausência; na leitura do acúmulo, a
 * primeira aparição de um ativo é abertura, não acúmulo.
 */
function snapshotComposition(assets: Asset[]): { id: string; btcSats: number }[] {
  const out: { id: string; btcSats: number }[] = []
  for (const a of assets) {
    if (!isGuardedKind(a.kind)) continue
    const sats = a.kind === 'btc-onchain' ? confirmedSats(a) : Math.round(a.quantity * 1e8)
    if (sats > 0) out.push({ id: a.id, btcSats: sats })
  }
  return out
}

/**
 * O registro do dia, ou nada se a conta sair dos limites do cofre: preço ou
 * quantidade absurdos não podem fazer a gravação inteira ser recusada por
 * causa de um registro.
 */
function snapshotFor(assets: Asset[], prices: Prices, date: string): Snapshot | undefined {
  const vals = assets.map((a) => valueAsset(a, prices))
  const t = totals(vals)
  const byAsset = snapshotComposition(assets)
  const snap = {
    date,
    usd: t.usd,
    sats: Math.round(t.sats),
    // Soma da composição, não da quantidade: o btcSats do registro é
    // saldo confirmado por construção (a guarda já bloqueava mempool, mas
    // o valor agora não depende dela).
    btcSats: byAsset.reduce((s, e) => s + e.btcSats, 0),
    ...(byAsset.length ? { byAsset } : {}),
  }
  const within = (n: number, max: number) => Number.isFinite(n) && n >= 0 && n <= max
  return within(snap.usd, 1e15) && within(snap.sats, 1e18) && within(snap.btcSats, 1e18)
    ? snap
    : undefined
}

/**
 * Atualiza o registro de hoje depois de uma edição manual, sem pedir nada a
 * mais: só se preços e todo saldo automático também forem de hoje. Com preço
 * ou saldo de ontem, o número seria uma mistura de dias com cara de registro
 * de hoje; aí não grava, e a próxima atualização completa registra.
 */
export function recordTodaySnapshot(data: VaultData, now = new Date()): VaultData {
  const today = toLocalDate(now)
  const sameDay = (iso?: string) => !!iso && toLocalDate(new Date(iso)) === today
  if (
    !data.prices ||
    !sameDay(data.prices.updatedAt) ||
    !canRecordSnapshot(data.assets, data.prices, []) ||
    !data.assets.every((a) => !KIND_INFO[a.kind].auto || sameDay(a.updatedAt))
  ) {
    return data
  }
  const snap = snapshotFor(data.assets, data.prices, today)
  return snap ? { ...data, snapshots: upsertSnapshot(data.snapshots, snap) } : data
}

export interface RefreshResult {
  data: VaultData
  errors: string[]
  cancelled: boolean
}

/** Onde a atualização está, para a tela não mostrar só um spinner. */
export interface RefreshProgress {
  /** Ativo automático em curso, começando em 1. */
  current: number
  total: number
  label: string
  /** Endereços BTC consultados neste ativo, quando se aplica. */
  scanned?: number
  /** Histórico em curso, já em frase curta para a tela. */
  history?: string
}

export interface RefreshOptions {
  signal?: AbortSignal
  forceFullScan?: boolean
  onProgress?: (p: RefreshProgress) => void
  /** Preços assim que chegam, sem esperar os saldos. */
  onPrices?: (p: Prices) => void
  /** Cada ativo assim que termina, para a tela andar junto. */
  onAsset?: (a: Asset) => void
}

/** Atualiza saldo de um único ativo automático (mantém o anterior em caso de erro). */
async function refreshAsset(a: Asset, options: RefreshOptions, onScanned: (n: number) => void, onHistory: (known: number, total: number) => void): Promise<Asset> {
  if (!KIND_INFO[a.kind].auto || !a.source) return a
  try {
    if (a.kind === 'btc-onchain') {
      const r = await fetchBtcBalance(a.source, a.scriptType, {
        cache: a.scanCache,
        history: a.txHistory,
        forceFullScan: options.forceFullScan,
        signal: options.signal,
        onProgress: onScanned,
        onHistoryProgress: onHistory,
      })
      return {
        ...a,
        quantity: r.btc,
        addressCount: r.addressCount,
        scanCache: r.scanCache,
        txHistory: r.txHistory,
        updatedAt: new Date().toISOString(),
        // Saldo novo com histórico velho é dito, e o erro também segura o
        // registro do dia, que só nasce de rodada inteira e fresca.
        error: r.historyError ? `Histórico: ${r.historyError}` : undefined,
      }
    }
    const q = await fetchUsdcBalance(a.source, options.signal)
    return { ...a, quantity: q, updatedAt: new Date().toISOString(), error: undefined }
  } catch (e) {
    if (isAbortError(e) || options.signal?.aborted) throw new DOMException('Cancelado', 'AbortError')
    // Erro gravado tem teto: texto de fora nunca encosta no limite do cofre.
    return { ...a, error: (e instanceof Error ? e.message : 'Falha ao atualizar').slice(0, 300) }
  }
}

/**
 * Atualiza preços, saldos automáticos, histórico e registra o snapshot do dia.
 * Preços e cada ativo são entregues assim que chegam. Cancelar mantém o que
 * já terminou, não marca erro em ativo nenhum e não registra snapshot.
 */
export async function refreshAll(data: VaultData, options: RefreshOptions = {}): Promise<RefreshResult> {
  const errors: string[] = []
  const auto = data.assets.filter((a) => KIND_INFO[a.kind].auto && a.source)

  const pricesPromise = fetchPrices(options.signal)
    .then((p) => {
      options.onPrices?.(p)
      return p
    })
    .catch((e: Error) => {
      if (!isAbortError(e) && !options.signal?.aborted) errors.push(`Preços: ${e.message}`)
      return data.prices
    })

  // BTC sequencial para respeitar o rate limit do mempool.space
  let assets = [...data.assets]
  let cancelled = false
  for (const [i, a] of auto.entries()) {
    if (options.signal?.aborted) {
      cancelled = true
      break
    }
    let scanned: number | undefined
    const progress = (history?: string) =>
      options.onProgress?.({ current: i + 1, total: auto.length, label: a.label, scanned, history })
    progress()
    try {
      const fresh = await refreshAsset(
        a, options,
        (n) => { scanned = n; progress() },
        (known, total) => progress(total > 0 ? `histórico ${known.toLocaleString('pt-BR')} de ${total.toLocaleString('pt-BR')}` : undefined),
      )
      assets[assets.findIndex((x) => x.id === a.id)] = fresh
      options.onAsset?.(fresh)
    } catch (e) {
      if (!isAbortError(e)) throw e
      cancelled = true
      break
    }
  }

  const pricesRes = await pricesPromise
  if (cancelled || options.signal?.aborted) {
    return { data: { ...data, assets, prices: pricesRes }, errors: [], cancelled: true }
  }

  for (const a of assets) if (a.error && auto.some((x) => x.id === a.id)) errors.push(`${a.label}: ${a.error}`)

  let history = data.history
  const historyErrors: string[] = []
  const today = toLocalDate(new Date())
  // Cadências separadas: câmbio uma vez por dia, série completa do BTC só
  // quando devida (ver btcHistoryDue), nunca a cada abertura.
  const want = {
    btc: btcHistoryDue(history, assets),
    fx: !history || toLocalDate(new Date(history.fetchedAt)) !== today,
  }
  if (want.btc || want.fx) {
    const fetched = await fetchHistory(options.signal, data.history, want).catch((e: Error) => {
      // Falha dita, não engolida: série velha sem aviso vira "sem preço" misterioso.
      if (!isAbortError(e)) historyErrors.push(`Histórico de preços: ${e.message}. Atualize de novo em um minuto.`)
      return undefined
    })
    if (fetched) {
      history = fetched.history
      // A série crua casa as entradas aqui e morre em memória; no cofre
      // ficam a diária reduzida e o ponto de cada entrada.
      if (fetched.btcPoints) assets = matchMarketPrices(assets, fetched.btcPoints)
      if (fetched.btcError) historyErrors.push(`Histórico de preços: ${fetched.btcError}. A série em cache ficou.`)
      if (fetched.fxError) historyErrors.push(`Câmbio do histórico: ${fetched.fxError}. O câmbio em cache ficou.`)
    }
  }
  if (history) history = withCurrentBtcPrice(history, pricesRes, today)
  if (options.signal?.aborted) {
    return { data: { ...data, assets, prices: pricesRes, history }, errors: [], cancelled: true }
  }

  let snapshots = data.snapshots
  if (pricesRes && canRecordSnapshot(assets, pricesRes, errors)) {
    const snap = snapshotFor(assets, pricesRes, today)
    if (snap) snapshots = upsertSnapshot(snapshots, snap)
    else errors.push('Registro do dia fora dos limites e não foi gravado.')
  }

  errors.push(...historyErrors)
  return { data: { ...data, assets, prices: pricesRes, history, snapshots }, errors, cancelled: false }
}

/** Origem comparável: espaços fora, 0x e bech32 sem caso, checksum fora. */
export function normalizeSource(kind: AssetKind, source: string): string {
  const s = source.trim()
  if (kind === 'usdc-base') return s.toLowerCase()
  const noChecksum = s.replace(/#[a-z0-9]{8}$/, '')
  return /^bc1/i.test(noChecksum) ? noChecksum.toLowerCase() : noChecksum
}

function sourceKey(a: Pick<Asset, 'kind' | 'source' | 'scriptType'>): string | undefined {
  if (!a.source) return undefined
  const normalized = normalizeSource(a.kind, a.source)
  if (a.kind !== 'btc-onchain') return `${a.kind}:${normalized}`
  try {
    const spec = parseBtcSource(a.source, a.scriptType)
    // A mesma xpub em outro tipo de endereço deriva outros endereços.
    return spec.type === 'address'
      ? `btc:address:${normalized.toLowerCase()}`
      : `btc:${normalized}:${spec.script}:${JSON.stringify(spec.chains)}`
  } catch {
    return `btc:${normalized}`
  }
}

/**
 * Outro ativo já conta este saldo? Origem igual, ou endereço que sai de uma
 * xpub já cadastrada (e o contrário). Limite honesto: descriptor e xpub da
 * mesma chave escritos de jeitos diferentes não são reconhecidos como iguais,
 * e endereço além do intervalo conhecido mais 20 também não.
 */
export function findDuplicateSource(
  assets: Asset[],
  candidate: Pick<Asset, 'id' | 'kind' | 'source' | 'scriptType'>,
): { asset: Asset; inside: boolean } | undefined {
  if (!candidate.source || !KIND_INFO[candidate.kind].auto) return undefined
  const key = sourceKey(candidate)
  for (const other of assets) {
    if (other.id === candidate.id || !other.source || other.kind !== candidate.kind) continue
    if (sourceKey(other) === key) return { asset: other, inside: false }
    if (candidate.kind !== 'btc-onchain') continue
    const inside =
      addressInSource(candidate.source, other.source, other.scriptType, other.scanCache) ||
      addressInSource(other.source, candidate.source, candidate.scriptType)
    if (inside) return { asset: other, inside: true }
  }
  return undefined
}

