import { fetchUsdcBalance } from './base'
import { addressInSource, fetchBtcBalance, historyCoverage, parseBtcSource, type HistoryCoverage } from './btc'
import { isAbortError } from './net'
import { toLocalDate } from './format'
import { btcCostBasis, matchMarketPrices, migrateTxPrices } from './pl'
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
  valueBrl: number
  valueUsd: number
  sats: number
  costUsd: number
  pnlUsd: number
  pnlPct: number
  /** Preço médio efetivo do custo usado, para a tela e o CSV. */
  avgPriceUsd: number
  /** L/P usa preço de dia de entrada ainda sem correção manual. */
  pnlEstimated: boolean
  /** Sats BTC fora do L/P por falta de preço. */
  unpricedSats: number
  /** Cobertura conferida do histórico on-chain, quando há cache. */
  coverage?: HistoryCoverage
  /** Líquido sem confirmação, em sats; fora de custo e de registro do dia. */
  pendingSats: number
}

/**
 * Valor e L/P de um ativo, em dólar: uma régua só. L/P é só do BTC
 * (on-chain, L-BTC e Lightning): USDC e DePix são caixa, entram no
 * patrimônio, na alocação e no gráfico, mas custo de caixa era burocracia
 * por centavos de câmbio. Custo de caixa já guardado no cofre fica guardado
 * e ignorado aqui, nunca apagado em silêncio. No BTC, preço médio em US$
 * informado à mão vence sempre; preço antigo em real não tem data, então
 * não converte em silêncio nem deixa o automático assumir por cima: o L/P
 * pausa até o preço em dólar ser informado (ou o antigo descartado). Sem
 * preço médio, BTC on-chain usa o custo das entradas (ver pl.ts).
 */
export function valueAsset(asset: Asset, prices?: Prices, history?: PriceHistory): AssetValuation {
  const price = prices ? unitPrice(asset.kind, prices) : { brl: 0, usd: 0 }
  const valueBrl = asset.quantity * price.brl
  const valueUsd = asset.quantity * price.usd
  const sats = prices && prices.btc.usd > 0 ? (valueUsd / prices.btc.usd) * 1e8 : 0
  const base = {
    asset, valueBrl, valueUsd, sats, pnlEstimated: false, unpricedSats: 0,
    coverage: asset.kind === 'btc-onchain' ? historyCoverage(asset.txHistory) : undefined,
    pendingSats: (asset.txHistory?.counts ?? []).reduce((n, c) => n + (c.mempoolSats ?? 0), 0),
  }
  if (!KIND_INFO[asset.kind].btcBased) {
    return { ...base, costUsd: 0, pnlUsd: 0, pnlPct: NaN, avgPriceUsd: 0 }
  }
  if ((asset.avgPriceUsd ?? 0) > 0) {
    const costUsd = asset.quantity * (asset.avgPriceUsd ?? 0)
    const pnlUsd = valueUsd - costUsd
    return { ...base, costUsd, pnlUsd, pnlPct: costUsd > 0 ? pnlUsd / costUsd : NaN, avgPriceUsd: asset.avgPriceUsd ?? 0 }
  }
  if (asset.avgPriceBrl > 0 || asset.kind !== 'btc-onchain') {
    return { ...base, costUsd: 0, pnlUsd: 0, pnlPct: NaN, avgPriceUsd: 0 }
  }
  const basis = btcCostBasis(asset, history?.btcUsd, history?.usdcBrl)
  if (!basis) return { ...base, costUsd: 0, pnlUsd: 0, pnlPct: NaN, avgPriceUsd: 0 }
  const pnlUsd = (basis.pricedSats / 1e8) * price.usd - basis.costUsd
  return {
    ...base,
    costUsd: basis.costUsd,
    pnlUsd,
    pnlPct: basis.costUsd > 0 ? pnlUsd / basis.costUsd : NaN,
    avgPriceUsd: basis.pricedSats > 0 ? basis.costUsd / (basis.pricedSats / 1e8) : 0,
    pnlEstimated: basis.estimated,
    unpricedSats: basis.unpricedSats,
  }
}

/** Histórico parcial só suja o L/P automático; médio informado à mão não depende dele. */
export const historyMakesPartial = (v: AssetValuation) =>
  !!v.coverage?.partial && (v.asset.avgPriceUsd ?? 0) === 0 && v.asset.avgPriceBrl === 0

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
  // Caixa fora de propósito não é parcial: parcial é só faltar custo de
  // BTC, ou haver sats sem preço.
  const priced = vals.filter((v) => v.costUsd > 0 && v.valueUsd > 0)
  const cost = priced.reduce((s, v) => s + v.costUsd, 0)
  const pnl = priced.reduce((s, v) => s + v.pnlUsd, 0)
  const partial =
    priced.length < vals.filter((v) => KIND_INFO[v.asset.kind].btcBased && v.asset.quantity > 0).length ||
    vals.some((v) => v.unpricedSats > 0 || (historyMakesPartial(v) && v.costUsd > 0))
  const estimated = priced.some((v) => v.pnlEstimated)
  return { ...t, cost, pnl, pnlPct: cost > 0 ? pnl / cost : NaN, partial, estimated }
}

export interface OnchainAverage {
  /** Custo médio por BTC, em dólar. */
  priceUsd: number
  /** Algum custo incluído veio do mercado na entrada. */
  estimated: boolean
  /** Há on-chain com saldo sem custo, sats sem preço ou histórico parcial. */
  partial: boolean
}

/**
 * Preço médio do BTC on-chain inteiro, para a linha do gráfico: todas as
 * carteiras on-chain com custo, ponderadas pela parte com custo de cada uma
 * (custo ÷ médio, das valuations que o L/P já calculou — nenhum segundo
 * caminho de conta). L-BTC e Lightning ficam fora, como as marcas do
 * gráfico: ele é do on-chain. Sem custo nenhum, nada: linha inventada é
 * pior que linha nenhuma.
 */
export function onchainAverage(vals: AssetValuation[]): OnchainAverage | undefined {
  const onchain = vals.filter((v) => v.asset.kind === 'btc-onchain')
  const priced = onchain.filter((v) => v.costUsd > 0 && v.avgPriceUsd > 0)
  const cost = priced.reduce((s, v) => s + v.costUsd, 0)
  const btc = priced.reduce((s, v) => s + v.costUsd / v.avgPriceUsd, 0)
  if (cost <= 0 || btc <= 0) return undefined
  return {
    priceUsd: cost / btc,
    estimated: priced.some((v) => v.pnlEstimated),
    partial:
      onchain.some((v) => v.asset.quantity > 0 && !(v.costUsd > 0 && v.avgPriceUsd > 0)) ||
      onchain.some((v) => v.unpricedSats > 0 || (historyMakesPartial(v) && v.costUsd > 0)),
  }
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
 * O registro do dia, ou nada se a conta sair dos limites do cofre: preço ou
 * quantidade absurdos não podem fazer a gravação inteira ser recusada por
 * causa de um registro.
 */
function snapshotFor(assets: Asset[], prices: Prices, date: string): Snapshot | undefined {
  const vals = assets.map((a) => valueAsset(a, prices))
  const t = totals(vals)
  const snap = {
    date,
    brl: t.brl,
    usd: t.usd,
    sats: Math.round(t.sats),
    btcSats: Math.round(breakdown(vals).btc.sats),
  }
  const within = (n: number, max: number) => Number.isFinite(n) && n >= 0 && n <= max
  return within(snap.brl, 1e15) && within(snap.usd, 1e15) && within(snap.sats, 1e18) && within(snap.btcSats, 1e18)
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
  // Correção antiga em real ganha o dólar do dia do bloco, sem apagar o real.
  if (history) for (let i = 0; i < assets.length; i++) assets[i] = migrateTxPrices(assets[i], history.usdcBrl)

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

