import { fetchUsdcBalance } from './base'
import { fetchBtcBalance } from './btc'
import { toLocalDate } from './format'
import { fetchHistory, fetchPrices } from './prices'
import type { Asset, AssetKind, PricePair, Prices, Snapshot, VaultData } from './types'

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
}

export function valueAsset(asset: Asset, prices?: Prices): AssetValuation {
  const price = prices ? unitPrice(asset.kind, prices) : { brl: 0, usd: 0 }
  const valueBrl = asset.quantity * price.brl
  const valueUsd = asset.quantity * price.usd
  const sats = prices && prices.btc.brl > 0 ? (valueBrl / prices.btc.brl) * 1e8 : 0
  const costBrl = asset.quantity * asset.avgPriceBrl
  const pnlBrl = valueBrl - costBrl
  return { asset, valueBrl, valueUsd, sats, costBrl, pnlBrl, pnlPct: costBrl > 0 ? pnlBrl / costBrl : NaN }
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
  // Lucro/prejuízo compara só ativos com preço médio informado (e já cotados).
  const priced = vals.filter((v) => v.costBrl > 0 && v.valueBrl > 0)
  const cost = priced.reduce((s, v) => s + v.costBrl, 0)
  const pnl = priced.reduce((s, v) => s + v.pnlBrl, 0)
  const partial = priced.length < vals.filter((v) => v.asset.quantity > 0).length
  return { ...t, cost, pnl, pnlPct: cost > 0 ? pnl / cost : NaN, partial }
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

function upsertSnapshot(list: Snapshot[], snap: Snapshot): Snapshot[] {
  const rest = list.filter((s) => s.date !== snap.date)
  return [...rest, snap].sort((a, b) => a.date.localeCompare(b.date)).slice(-400)
}

export interface RefreshResult {
  data: VaultData
  errors: string[]
}

/** Atualiza saldo de um único ativo automático (mantém o anterior em caso de erro). */
async function refreshAsset(a: Asset): Promise<Asset> {
  if (!KIND_INFO[a.kind].auto || !a.source) return a
  try {
    if (a.kind === 'btc-onchain') {
      const r = await fetchBtcBalance(a.source, a.scriptType)
      return { ...a, quantity: r.btc, addressCount: r.addressCount, updatedAt: new Date().toISOString(), error: undefined }
    }
    const q = await fetchUsdcBalance(a.source)
    return { ...a, quantity: q, updatedAt: new Date().toISOString(), error: undefined }
  } catch (e) {
    return { ...a, error: e instanceof Error ? e.message : 'Falha ao atualizar' }
  }
}

/** Atualiza preços, saldos automáticos, histórico e registra o snapshot do dia. */
export async function refreshAll(data: VaultData): Promise<RefreshResult> {
  const errors: string[] = []

  const [pricesRes, assets] = await Promise.all([
    fetchPrices().catch((e: Error) => {
      errors.push(`Preços: ${e.message}`)
      return data.prices
    }),
    // BTC sequencial para respeitar o rate limit do mempool.space
    (async () => {
      const out: Asset[] = []
      for (const a of data.assets) out.push(await refreshAsset(a))
      return out
    })(),
  ])

  for (const a of assets) if (a.error) errors.push(`${a.label}: ${a.error}`)

  let history = data.history
  const today = toLocalDate(new Date())
  if (!history || toLocalDate(new Date(history.fetchedAt)) !== today) {
    history = await fetchHistory().catch(() => data.history)
  }

  let snapshots = data.snapshots
  // Só registra o dia se preços e saldos vieram sem erro.
  if (pricesRes && errors.length === 0) {
    const t = totals(assets.map((a) => valueAsset(a, pricesRes)))
    snapshots = upsertSnapshot(snapshots, {
      date: today,
      brl: t.brl,
      usd: t.usd,
      sats: Math.round(t.sats),
      btcSats: Math.round(breakdown(assets.map((a) => valueAsset(a, pricesRes))).btc.sats),
    })
  }

  return { data: { ...data, assets, prices: pricesRes, history, snapshots }, errors }
}

export interface ChartPoint {
  date: string
  brl: number
  estimated: boolean
}

/**
 * Série dos últimos 90 dias. Dias com snapshot usam o valor registrado;
 * dias sem registro são estimados com as quantidades atuais × preço histórico.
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

  const points: ChartPoint[] = []
  const now = new Date()
  for (let i = 89; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i)
    const date = toLocalDate(d)
    const snap = snaps.get(date)
    if (snap !== undefined) {
      points.push({ date, brl: snap, estimated: false })
      continue
    }
    const b = btcHist.get(date)
    const u = usdcHist.get(date)
    if (b === undefined || u === undefined) continue
    points.push({ date, brl: btcQty * b + usdcQty * u + brlQty, estimated: true })
  }
  return points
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
