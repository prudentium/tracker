import { fetchUsdcBalance } from './base'
import { addressInSource, fetchBtcBalance, parseBtcSource } from './btc'
import { isAbortError } from './net'
import { toLocalDate } from './format'
import { btcCostBasis } from './pl'
import { fetchHistory, fetchPrices } from './prices'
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
  valueBrl: number
  valueUsd: number
  sats: number
  costBrl: number
  pnlBrl: number
  pnlPct: number
  /** Preço médio efetivo do custo usado, para a tela e o CSV. */
  avgPriceBrl: number
  /** L/P usa preço de dia de entrada ainda sem correção manual. */
  pnlEstimated: boolean
  /** Sats BTC fora do L/P por falta de preço. */
  unpricedSats: number
}

/**
 * Valor e L/P de um ativo. Preço médio informado à mão vence sempre: é a
 * correção simples, e nunca é descartado em silêncio. Sem ele, BTC on-chain
 * com histórico usa o custo das entradas (ver pl.ts), comparando só os sats
 * com preço; os demais ativos ficam sem L/P até terem preço médio.
 */
export function valueAsset(asset: Asset, prices?: Prices, history?: PriceHistory): AssetValuation {
  const price = prices ? unitPrice(asset.kind, prices) : { brl: 0, usd: 0 }
  const valueBrl = asset.quantity * price.brl
  const valueUsd = asset.quantity * price.usd
  const sats = prices && prices.btc.brl > 0 ? (valueBrl / prices.btc.brl) * 1e8 : 0
  const base = { asset, valueBrl, valueUsd, sats, pnlEstimated: false, unpricedSats: 0 }
  if (asset.avgPriceBrl > 0 || asset.kind !== 'btc-onchain') {
    const costBrl = asset.quantity * asset.avgPriceBrl
    const pnlBrl = valueBrl - costBrl
    return { ...base, costBrl, pnlBrl, pnlPct: costBrl > 0 ? pnlBrl / costBrl : NaN, avgPriceBrl: asset.avgPriceBrl }
  }
  const basis = btcCostBasis(asset, history?.btcBrl)
  if (!basis) return { ...base, costBrl: 0, pnlBrl: 0, pnlPct: NaN, avgPriceBrl: 0 }
  const pnlBrl = (basis.pricedSats / 1e8) * price.brl - basis.costBrl
  return {
    ...base,
    costBrl: basis.costBrl,
    pnlBrl,
    pnlPct: basis.costBrl > 0 ? pnlBrl / basis.costBrl : NaN,
    avgPriceBrl: basis.pricedSats > 0 ? basis.costBrl / (basis.pricedSats / 1e8) : 0,
    pnlEstimated: basis.estimated,
    unpricedSats: basis.unpricedSats,
  }
}

export function totals(vals: AssetValuation[]) {
  const t = vals.reduce(
    (acc, v) => ({
      brl: acc.brl + v.valueBrl,
      usd: acc.usd + v.valueUsd,
      sats: acc.sats + v.sats,
    }),
    { brl: 0, usd: 0, sats: 0 },
  )
  // Lucro/prejuízo compara só a parte com custo conhecido (e já cotada).
  const priced = vals.filter((v) => v.costBrl > 0 && v.valueBrl > 0)
  const cost = priced.reduce((s, v) => s + v.costBrl, 0)
  const pnl = priced.reduce((s, v) => s + v.pnlBrl, 0)
  const partial =
    priced.length < vals.filter((v) => v.asset.quantity > 0).length || vals.some((v) => v.unpricedSats > 0)
  const estimated = priced.some((v) => v.pnlEstimated)
  return { ...t, cost, pnl, pnlPct: cost > 0 ? pnl / cost : NaN, partial, estimated }
}

/** Separa o que é bitcoin de verdade do que é dólar/real. */
export function breakdown(vals: AssetValuation[]) {
  const btc = vals.filter((v) => KIND_INFO[v.asset.kind].btcBased)
  const fiat = vals.filter((v) => !KIND_INFO[v.asset.kind].btcBased)
  const sum = (list: AssetValuation[], f: (v: AssetValuation) => number) => list.reduce((s, v) => s + f(v), 0)
  return {
    btc: {
      sats: sum(btc, (v) => v.asset.quantity * 1e8),
      brl: sum(btc, (v) => v.valueBrl),
      usd: sum(btc, (v) => v.valueUsd),
    },
    fiat: { brl: sum(fiat, (v) => v.valueBrl), usd: sum(fiat, (v) => v.valueUsd) },
    equivalentSats: sum(
      vals.filter((v) => v.asset.inEquivalent !== false),
      (v) => v.sats,
    ),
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
    assets.every((a) => !KIND_INFO[a.kind].auto || (!!a.source && !!a.updatedAt && !a.error))
  )
}

function upsertSnapshot(list: Snapshot[], snap: Snapshot): Snapshot[] {
  const rest = list.filter((s) => s.date !== snap.date)
  return [...rest, snap].sort((a, b) => a.date.localeCompare(b.date)).slice(-400)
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
async function refreshAsset(a: Asset, options: RefreshOptions, onScanned: (n: number) => void): Promise<Asset> {
  if (!KIND_INFO[a.kind].auto || !a.source) return a
  try {
    if (a.kind === 'btc-onchain') {
      const r = await fetchBtcBalance(a.source, a.scriptType, {
        cache: a.scanCache,
        history: a.txHistory,
        forceFullScan: options.forceFullScan,
        signal: options.signal,
        onProgress: onScanned,
      })
      return {
        ...a,
        quantity: r.btc,
        addressCount: r.addressCount,
        scanCache: r.scanCache,
        txHistory: r.txHistory,
        updatedAt: new Date().toISOString(),
        error: undefined,
      }
    }
    const q = await fetchUsdcBalance(a.source, options.signal)
    return { ...a, quantity: q, updatedAt: new Date().toISOString(), error: undefined }
  } catch (e) {
    if (isAbortError(e) || options.signal?.aborted) throw new DOMException('Cancelado', 'AbortError')
    return { ...a, error: e instanceof Error ? e.message : 'Falha ao atualizar' }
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
  const assets = [...data.assets]
  let cancelled = false
  for (const [i, a] of auto.entries()) {
    if (options.signal?.aborted) {
      cancelled = true
      break
    }
    const progress = (scanned?: number) =>
      options.onProgress?.({ current: i + 1, total: auto.length, label: a.label, scanned })
    progress()
    try {
      const fresh = await refreshAsset(a, options, progress)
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
  let historyError: string | undefined
  const today = toLocalDate(new Date())
  // Série curta é a antiga, de 90 dias: busca a ampla mesmo no mesmo dia.
  if (!history || toLocalDate(new Date(history.fetchedAt)) !== today || history.btcBrl.length < 300) {
    history = await fetchHistory(options.signal, data.history).catch((e: Error) => {
      // Falha dita, não engolida: série curta sem aviso vira "sem preço" misterioso.
      if (!isAbortError(e)) historyError = `Histórico de preços: ${e.message}. Atualize de novo em um minuto.`
      return data.history
    })
  }
  if (options.signal?.aborted) {
    return { data: { ...data, assets, prices: pricesRes, history }, errors: [], cancelled: true }
  }

  let snapshots = data.snapshots
  if (pricesRes && canRecordSnapshot(assets, pricesRes, errors)) {
    const t = totals(assets.map((a) => valueAsset(a, pricesRes)))
    snapshots = upsertSnapshot(snapshots, {
      date: today,
      brl: t.brl,
      usd: t.usd,
      sats: Math.round(t.sats),
      btcSats: Math.round(breakdown(assets.map((a) => valueAsset(a, pricesRes))).btc.sats),
    })
  }

  if (historyError) errors.push(historyError)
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

export interface ChartPoint {
  date: string
  /** Patrimônio registrado naquele dia, com os ativos daquele dia. */
  recorded: number | null
  /** Quantidades de hoje ao preço daquele dia; não é o patrimônio que houve. */
  estimated: number | null
}

/**
 * Últimos 90 dias, um ponto por dia, com registrado e estimado em séries
 * separadas. Ligar as duas numa linha só fazia compra ou ativo adicionado
 * virar vale ou degrau falso na costura. Dia sem dado é `null`, então o
 * buraco ocupa o seu lugar no eixo em vez de ser comprimido. Preço histórico
 * só é exigido do que a carteira tem: sem USDC, faltar USDC não abre buraco.
 */
export function buildSeries(data: VaultData): ChartPoint[] {
  const snaps = new Map(data.snapshots.map((s) => [s.date, s.brl]))
  const btcHist = new Map(data.history?.btcBrl ?? [])
  const usdcHist = new Map(data.history?.usdcBrl ?? [])

  let btcQty = 0
  let usdcQty = 0
  let brlQty = 0
  for (const a of data.assets) {
    if (KIND_INFO[a.kind].btcBased) btcQty += a.quantity
    else if (a.kind === 'usdc-base') usdcQty += a.quantity
    else brlQty += a.quantity
  }

  const estimate = (date: string): number | null => {
    if (btcQty === 0 && usdcQty === 0 && brlQty === 0) return null
    const b = btcHist.get(date)
    const u = usdcHist.get(date)
    if ((btcQty > 0 && b === undefined) || (usdcQty > 0 && u === undefined)) return null
    return btcQty * (b ?? 0) + usdcQty * (u ?? 0) + brlQty
  }

  const points: ChartPoint[] = []
  const now = new Date()
  for (let i = 89; i >= 0; i--) {
    const date = toLocalDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() - i))
    points.push({ date, recorded: snaps.get(date) ?? null, estimated: estimate(date) })
  }
  return points
}

/**
 * Faixa vertical com folga, para a linha não encostar nas bordas nem exagerar
 * movimento pequeno. Série chata ganha folga proporcional ao próprio valor.
 */
export function chartDomain(points: ChartPoint[]): [number, number] {
  const values = points.flatMap((p) => [p.recorded, p.estimated]).filter((v): v is number => v !== null)
  if (values.length === 0) return [0, 1]
  const min = Math.min(...values)
  const max = Math.max(...values)
  const pad = max > min ? (max - min) * 0.08 : Math.max(Math.abs(max) * 0.05, 1)
  return [Math.max(0, min - pad), max + pad]
}

export interface MonthGain {
  month: string
  sats: number
}

/**
 * Variação mensal do bitcoin (sats) a partir dos registros diários.
 * Compara o último registro de cada mês com o último do mês anterior; o primeiro mês
 * só conta a partir do primeiro registro. Inclui qualquer mudança de saldo, não só compras.
 */
export function monthlyGains(snapshots: Snapshot[]): MonthGain[] {
  const last = new Map<string, number>()
  const first = new Map<string, number>()
  for (const s of snapshots) {
    if (s.btcSats === undefined) continue
    const m = s.date.slice(0, 7)
    if (!first.has(m)) first.set(m, s.btcSats)
    last.set(m, s.btcSats)
  }
  const months = [...last.keys()].sort()
  return months.map((m, i) => ({
    month: m,
    sats: (last.get(m) ?? 0) - (i === 0 ? (first.get(m) ?? 0) : (last.get(months[i - 1]) ?? 0)),
  }))
}
