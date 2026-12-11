/**
 * Compra de L-BTC registrada à mão: sats que entraram, DePix que saiu.
 * Nada aqui vai para a rede: o câmbio do dia vem da série já guardada no
 * aparelho, e o custo de uma compra sai do que foi de fato pago, não de
 * uma cotação de fora. A transferência ligada segue o mesmo espírito:
 * marcar uma entrada on-chain como vinda do Liquid é dizer de onde ela
 * veio e baixar o L-BTC para não contar duas vezes — sem carregar custo
 * para lugar nenhum, sem exigir custo conhecido.
 *
 * Os lotes FIFO continuam porque a linha do médio aprox. fala do que
 * restou: sem consumir os lotes nas saídas, compra já gasta seguiria
 * pesando na linha. O médio guardado e os lotes são contabilidade da
 * linha, não L/P — nada disto aparece na tela.
 */
import { fmtQty, toLocalDate } from './format'
import { btcPriceOn, isInflow, priceOn } from './pl'
import type { Asset, LbtcPurchase, LiquidLink } from './types'

/** Teto de registros por ativo: folga para anos de compras, sem pesar o cofre. */
export const MAX_PURCHASES = 2000

/** Teto de transferências ligadas por ativo on-chain. */
export const MAX_LIQUID_LINKS = 2000

/**
 * Custo real efetivo por BTC, em dólar: DePix pago convertido pelo câmbio
 * do dia da compra (R$ por US$). 1 DePix = R$ 1, então o dólar pago é
 * DePix ÷ câmbio, e o custo por BTC divide pelos sats que entraram.
 * Spread e taxas já estão dentro, porque é o que foi de fato pago.
 */
export function realCostUsdPerBtc(depixPaid: number, sats: number, fxBrlPerUsd: number): number | undefined {
  if (!Number.isFinite(depixPaid) || !Number.isFinite(sats) || !Number.isFinite(fxBrlPerUsd)) return undefined
  if (depixPaid <= 0 || sats <= 0 || fxBrlPerUsd <= 0) return undefined
  return depixPaid / fxBrlPerUsd / (sats / 1e8)
}

/**
 * Monta o registro da compra: só data, sats e DePix pago. O registro não
 * guarda preço desde a remoção do L/P — nem custo real, nem mercado na
 * entrada. A data é a escolhida — ou ausente, quando não é conhecida.
 * Nunca se preenche hoje em silêncio: compra sem data fica sem data.
 */
export function lbtcPurchase(date: string | undefined, sats: number, depix?: number): LbtcPurchase {
  const paid = depix !== undefined && depix > 0 ? depix : undefined
  return { ...(date ? { date } : {}), sats, ...(paid !== undefined ? { depix: paid } : {}) }
}

/**
 * O que foi a entrada de sats no L-BTC. O app não adivinha: o mesmo gesto
 * vale criando ou aumentando. `abertura` é o saldo que já existia, sem
 * data e sem compra inventada; `manter` só corrige a quantidade.
 */
export type LbtcEntryReason = 'compra' | 'transferencia' | 'abertura' | 'manter'

export interface LbtcEntryInput {
  reason: LbtcEntryReason
  /** Sats que entraram (a quantidade inteira na criação, a diferença no aumento). */
  entrySats: number
  /** DePix pago na compra; 0 é sem DePix. */
  depixPaid: number
  /** Saldo DePix guardado; ausente sem ativo DePix. */
  depixBalance?: number
  /** YYYY-MM-DD da compra; ausente quando a data não é conhecida. */
  date?: string
}

export type LbtcEntryPlan =
  | { purchase?: LbtcPurchase; depixSpent?: number }
  | { error: string }

/**
 * Planeja uma entrada de sats no L-BTC — criando ou aumentando, o mesmo
 * gesto. Compra vira registro (com data ou sem data, nunca hoje
 * inventado); transferência e abertura não criam registro nem tocam em
 * preço; só corrigir não cria nada. DePix pago vira débito no mesmo
 * salvar — e só débito, sem custo real. O médio guardado não é tocado:
 * fica congelado no cofre.
 */
export function planLbtcEntry(input: LbtcEntryInput): LbtcEntryPlan {
  const { reason, entrySats, depixPaid, depixBalance, date } = input
  if (!Number.isInteger(entrySats) || entrySats <= 0) return { error: 'Quantidade inválida' }
  if (reason !== 'compra') return {}
  // Compra nova.
  if (!Number.isFinite(depixPaid) || depixPaid < 0) return { error: 'DePix pago inválido' }
  if (depixPaid > 0) {
    if (depixBalance !== undefined && depixPaid > depixBalance) {
      return { error: `DePix pago maior que o saldo DePix (${fmtQty(depixBalance, 2)}).` }
    }
    return { purchase: lbtcPurchase(date, entrySats, depixPaid), depixSpent: depixPaid }
  }
  return { purchase: lbtcPurchase(date, entrySats) }
}

/**
 * Baixa o DePix gasto do primeiro ativo DePix, sem passar de zero. Sem
 * ativo DePix cadastrado, nada muda — o custo real ainda é calculado, só
 * o saldo não é baixado.
 */
export function debitDepix(assets: Asset[], spent: number): Asset[] {
  if (!(spent > 0)) return assets
  let done = false
  return assets.map((a) => {
    if (done || a.kind !== 'depix') return a
    done = true
    return { ...a, quantity: Math.max(0, a.quantity - spent) }
  })
}

/**
 * Devolve DePix ao primeiro ativo DePix: o inverso do débito, para
 * corrigir ou apagar uma compra. Sem ativo DePix cadastrado, nada muda
 * — o registro da compra guarda o DePix pago mesmo assim, como na
 * compra nova.
 */
export function creditDepix(assets: Asset[], amount: number): Asset[] {
  if (!(amount > 0)) return assets
  let done = false
  return assets.map((a) => {
    if (done || a.kind !== 'depix') return a
    done = true
    return { ...a, quantity: a.quantity + amount }
  })
}

/** Sats de um saldo guardado em BTC, sem poeira de ponto flutuante. */
const toSats = (btc: number) => Math.round(btc * 1e8)

/** Saldo em BTC depois de tirar sats, sem passar de zero. */
const minusSats = (btc: number, sats: number) => Math.max(0, toSats(btc) - sats) / 1e8

/** Sats que restaram de uma compra: o lote inteiro quando nunca houve saída. */
const remainingSatsOf = (p: LbtcPurchase) => p.remainingSats ?? p.sats

/**
 * Custo por BTC de uma compra, em dólar, para a linha do médio aprox.:
 * o preço guardado na compra antiga, se houver; senão o custo real do
 * DePix pago pelo câmbio do dia da compra; senão o mercado na entrada
 * naquele dia. Sem data, sem preço guardado e sem DePix, não há custo
 * conhecido — e nada é inventado. A série é a diária já guardada no
 * aparelho; sem ela, só o preço guardado vale.
 */
export function purchaseUsdPerBtc(
  p: LbtcPurchase,
  btcUsd: [string, number][] = [],
  usdcBrl: [string, number][] = [],
): number | undefined {
  if (p.usdPerBtc !== undefined) return p.usdPerBtc
  if (!p.date) return undefined
  if (p.depix !== undefined) {
    const fx = priceOn(usdcBrl, p.date)
    if (fx !== undefined) return realCostUsdPerBtc(p.depix, p.sats, fx)
  }
  const day = btcPriceOn(btcUsd, p.date)
  return 'error' in day ? undefined : day.usd
}

/** Um lote do L-BTC: uma compra que restou, ou o saldo de abertura. */
export interface LbtcLot {
  /** Sats que restaram deste lote. */
  sats: number
  /** Custo por BTC em USD; ausente quando o custo não é conhecido. */
  usdPerBtc?: number
  /** YYYY-MM-DD da compra; ausente é abertura ou sem data. */
  date?: string
  /** Saldo que já existia sem registro: o lote mais antigo. */
  opening: boolean
}

/**
 * Custo do saldo de abertura, por BTC em dólar: o que sobra do custo
 * total guardado depois de tirar o custo dos lotes registrados. A abertura
 * é o resíduo — saldo menos compras registradas — então o custo dela é
 * derivado, nunca inventado: compra velha lançada depois abate a abertura
 * e o custo dela continua o mesmo. Sem médio guardado ou com números que
 * não fecham, não há custo conhecido para a abertura. O custo de cada
 * compra é o efetivo (guardado, DePix com câmbio do dia, ou mercado no
 * dia); sem série, só o guardado vale.
 */
export function lbtcOpeningAvg(
  asset: Asset,
  btcUsd: [string, number][] = [],
  usdcBrl: [string, number][] = [],
): number | undefined {
  const qtySats = toSats(asset.quantity)
  const covered = (asset.purchases ?? []).reduce((s, p) => s + remainingSatsOf(p), 0)
  const openingSats = qtySats - covered
  if (openingSats <= 0) return undefined
  const avg = asset.avgPriceUsd
  if (!avg || avg <= 0) return undefined
  // Compra sem custo conhecido (nem guardado, nem derivável da série):
  // sem ela, o custo da abertura não dá para derivar — e 0 × indefinido é
  // NaN, não zero.
  if ((asset.purchases ?? []).some((p) => remainingSatsOf(p) > 0 && purchaseUsdPerBtc(p, btcUsd, usdcBrl) === undefined)) return undefined
  const lotsCost = (asset.purchases ?? []).reduce(
    (s, p) => s + (remainingSatsOf(p) / 1e8) * (purchaseUsdPerBtc(p, btcUsd, usdcBrl) ?? 0),
    0,
  )
  const openingAvg = ((qtySats / 1e8) * avg - lotsCost) / (openingSats / 1e8)
  if (!Number.isFinite(openingAvg) || openingAvg <= 0) return undefined
  return openingAvg
}

/**
 * Lotes em ordem FIFO: a abertura primeiro, depois as compras por data —
 * a mais velha primeiro, mesmo lançada depois — e as sem data por último,
 * na ordem em que foram registradas. Só lotes com sats que restaram. O
 * custo de cada lote é o efetivo (ver purchaseUsdPerBtc); sem série, só
 * o preço guardado na compra antiga vale.
 */
export function lbtcLots(
  asset: Asset,
  btcUsd: [string, number][] = [],
  usdcBrl: [string, number][] = [],
): LbtcLot[] {
  const qtySats = toSats(asset.quantity)
  const covered = (asset.purchases ?? []).reduce((s, p) => s + remainingSatsOf(p), 0)
  const openingSats = Math.max(0, qtySats - covered)
  const out: LbtcLot[] = []
  if (openingSats > 0) {
    const avg = lbtcOpeningAvg(asset, btcUsd, usdcBrl)
    out.push({ sats: openingSats, ...(avg !== undefined ? { usdPerBtc: avg } : {}), opening: true })
  }
  const lots = (asset.purchases ?? [])
    .map((p, idx) => ({ sats: remainingSatsOf(p), usdPerBtc: purchaseUsdPerBtc(p, btcUsd, usdcBrl), date: p.date, idx }))
    .filter((l) => l.sats > 0)
    .sort((a, b) => (a.date ?? '9999-12-31').localeCompare(b.date ?? '9999-12-31') || a.idx - b.idx)
  for (const l of lots) out.push({ sats: l.sats, usdPerBtc: l.usdPerBtc, ...(l.date ? { date: l.date } : {}), opening: false })
  return out
}

/**
 * Custo dos primeiros sats que sairiam, por BTC em dólar: a abertura
 * primeiro, depois as compras mais velhas. Qualquer pedaço sem custo
 * conhecido derruba a conta inteira, em vez de inventar preço para ele.
 * Sair mais do que os lotes cobrem também é nada — a conta é do que
 * existe, não do que falta. Sem série, só o preço guardado vale.
 */
export function lbtcOutflowCost(
  asset: Asset,
  satsOut: number,
  btcUsd: [string, number][] = [],
  usdcBrl: [string, number][] = [],
): number | undefined {
  if (!Number.isInteger(satsOut) || satsOut <= 0) return undefined
  let left = satsOut
  let cost = 0
  for (const lot of lbtcLots(asset, btcUsd, usdcBrl)) {
    if (left <= 0) break
    const take = Math.min(left, lot.sats)
    if (lot.usdPerBtc === undefined) return undefined
    cost += (take / 1e8) * lot.usdPerBtc
    left -= take
  }
  if (left > 0) return undefined
  return cost / (satsOut / 1e8)
}

/**
 * Aplica uma saída de sats no L-BTC: consome os lotes FIFO e devolve as
 * compras com o que restou de cada uma, o médio do que restou e o custo
 * do que saiu. O médio é o custo total que restou dividido pela
 * quantidade que restou — nunca a média de tudo que já passou. Sem
 * quantidade, sem médio; sem custo conhecido para o que restou, sem médio
 * honesto. Não mexe na quantidade: quem chama já baixou. É o mínimo do
 * FIFO que a linha do médio aprox. precisa: sem consumir os lotes, compra
 * já gasta seguiria pesando na linha.
 */
export function applyLbtcOutflow(
  asset: Asset,
  satsOut: number,
  btcUsd: [string, number][] = [],
  usdcBrl: [string, number][] = [],
): { purchases?: LbtcPurchase[]; avgPriceUsd?: number; consumedAvg?: number } {
  const qtySats = toSats(asset.quantity)
  if (!Number.isInteger(satsOut) || satsOut <= 0) {
    return { purchases: asset.purchases, avgPriceUsd: asset.avgPriceUsd }
  }
  const out = Math.min(satsOut, qtySats)
  const consumedAvg = lbtcOutflowCost(asset, out, btcUsd, usdcBrl)
  // A abertura é consumida primeiro e some sozinha, porque ela é o
  // resíduo do saldo; só as compras registradas precisam de conta.
  const covered = (asset.purchases ?? []).reduce((s, p) => s + remainingSatsOf(p), 0)
  let left = Math.max(0, out - Math.max(0, qtySats - covered))
  const order = (asset.purchases ?? [])
    .map((p, idx) => ({ p, idx }))
    .filter(({ p }) => remainingSatsOf(p) > 0)
    .sort((a, b) => (a.p.date ?? '9999-12-31').localeCompare(b.p.date ?? '9999-12-31') || a.idx - b.idx)
  const purchases = (asset.purchases ?? []).map((p) => ({ ...p }))
  for (const { idx } of order) {
    if (left <= 0) break
    const take = Math.min(left, remainingSatsOf(purchases[idx]))
    const rest = remainingSatsOf(purchases[idx]) - take
    if (rest > 0) purchases[idx] = { ...purchases[idx], remainingSats: rest }
    else purchases[idx] = { ...purchases[idx], remainingSats: 0 }
    left -= take
  }
  const newQtySats = qtySats - out
  let avg: number | undefined
  if (newQtySats > 0) {
    const restSats = purchases.reduce((s, p) => s + remainingSatsOf(p), 0)
    // Compra sem custo conhecido (nem guardado, nem derivável da série):
    // o médio do que restou também não — e a soma com indefinido seria
    // NaN, não zero.
    const costKnown = purchases.every(
      (p) => remainingSatsOf(p) === 0 || purchaseUsdPerBtc(p, btcUsd, usdcBrl) !== undefined,
    )
    const restCost = costKnown
      ? purchases.reduce((s, p) => s + (remainingSatsOf(p) / 1e8) * (purchaseUsdPerBtc(p, btcUsd, usdcBrl) ?? 0), 0)
      : undefined
    const restOpeningSats = Math.max(0, newQtySats - restSats)
    if (restOpeningSats === 0) {
      // Tudo que restou tem lote com custo: a média é a dos lotes.
      avg = restSats > 0 && restCost !== undefined ? restCost / (restSats / 1e8) : undefined
    } else if (asset.avgPriceUsd && consumedAvg !== undefined) {
      // Abertura restou: o custo que restou sai do médio guardado menos o que saiu.
      const restTotal = (qtySats / 1e8) * asset.avgPriceUsd - (out / 1e8) * consumedAvg
      avg = restTotal > 0 ? restTotal / (newQtySats / 1e8) : undefined
    }
  }
  return {
    purchases: purchases.length ? purchases : undefined,
    ...(avg !== undefined ? { avgPriceUsd: avg } : {}),
    ...(consumedAvg !== undefined ? { consumedAvg } : {}),
  }
}

/**
 * Salvar um L-BTC editado: só a diminuição mexe nos lotes. Aumentar e
 * criar já passam pelo plano da entrada; diminuir consome FIFO e o médio
 * passa a ser o custo do que restou. Médio editado à mão na mesma edição
 * vence — é correção, não conta — mas os lotes são consumidos do mesmo
 * jeito, para nunca somarem mais que o saldo.
 */
export function applyLbtcSave(
  oldAsset: Asset,
  newAsset: Asset,
  btcUsd: [string, number][] = [],
  usdcBrl: [string, number][] = [],
): Asset {
  if (oldAsset.kind !== 'lbtc' || newAsset.kind !== 'lbtc') return newAsset
  const outSats = toSats(oldAsset.quantity) - toSats(newAsset.quantity)
  if (outSats <= 0) return newAsset
  const applied = applyLbtcOutflow(oldAsset, outSats, btcUsd, usdcBrl)
  const manualAvg = newAsset.avgPriceUsd !== oldAsset.avgPriceUsd
  // O médio guardado é dado congelado desde a remoção do L/P: quando a
  // conta não chega a um médio (custo desconhecido no que restou), o
  // guardado fica — só some quando o saldo zera, como antes.
  const avg = manualAvg
    ? newAsset.avgPriceUsd
    : (applied.avgPriceUsd ?? (toSats(newAsset.quantity) > 0 ? oldAsset.avgPriceUsd : undefined))
  return { ...newAsset, purchases: applied.purchases, avgPriceUsd: avg }
}

/**
 * Sugestão, nunca automática: entrada com valor parecido com o saldo
 * L-BTC — até 5% abaixo, que é a folga da taxa de saída do Liquid. A
 * entrada tem de caber no saldo; transferência parcial não é sugerida,
 * mas pode ser marcada à mão.
 */
export function looksLikeLiquidTransfer(entrySats: number, lbtcSats: number): boolean {
  if (entrySats <= 0 || lbtcSats <= 0) return false
  return entrySats <= lbtcSats && entrySats >= lbtcSats * 0.95
}

export type LinkLiquidResult = { assets: Asset[] } | { error: string }

/**
 * Marca uma entrada on-chain como vinda do Liquid: baixa o L-BTC pelo
 * que saiu de lá, e a diferença entre o que saiu e o que chegou fica
 * registrada como taxa. Sem conta dupla: depois de marcada, o L-BTC já
 * baixou e só o on-chain conta. Antes de marcar, o app não sabe que é
 * transferência — a sugestão nos Movimentos é o que chama para marcar,
 * nunca uma baixa silenciosa. Não carrega custo nem exige custo conhecido:
 * a marcação acontece mesmo sem ele.
 *
 * O custo do que saiu, quando conhecido, fica guardado no link sem nunca
 * aparecer na tela — só para o desfazer devolver o médio exatamente como
 * estava. Sem custo conhecido, o link nasce sem o campo e o desfazer
 * devolve só a quantidade. Se o que saiu for maior que o saldo L-BTC,
 * recusa: partir a entrada em "parte do Liquid, parte compra" seria
 * adivinhar a origem do resto.
 */
export function linkLiquidTransfer(
  assets: Asset[],
  onchainId: string,
  txid: string,
  sentSats: number,
  btcUsd: [string, number][] = [],
  usdcBrl: [string, number][] = [],
): LinkLiquidResult {
  const onchain = assets.find((a) => a.id === onchainId && a.kind === 'btc-onchain')
  if (!onchain) return { error: 'Ativo on-chain não encontrado' }
  const event = (onchain.txHistory?.events ?? []).find((e) => e.txid === txid)
  if (!event) return { error: 'Entrada não encontrada' }
  if (!event.confirmed || !isInflow(event)) return { error: 'Entrada não encontrada' }
  if ((onchain.liquidLinks ?? []).some((l) => l.txid === txid)) return { error: 'Entrada já marcada como vinda do Liquid' }
  if (!Number.isInteger(sentSats) || sentSats <= 0) return { error: 'Sats que saíram inválidos' }
  if (sentSats < event.netSats) return { error: 'Saiu menos do que chegou — confira os sats que saíram do Liquid' }
  const lbtc = assets.find((a) => a.kind === 'lbtc' && toSats(a.quantity) >= sentSats)
  if (!lbtc) return { error: 'Sats que saíram maiores que o saldo L-BTC' }
  // O que sai consome os lotes mais antigos primeiro: sem isto, compra já
  // gasta seguiria pesando na linha do médio aprox. — e o on-chain, que
  // já conta esses sats, contaria duas vezes no médio.
  const applied = applyLbtcOutflow(lbtc, sentSats, btcUsd, usdcBrl)
  const newQtySats = toSats(lbtc.quantity) - sentSats
  const link: LiquidLink = {
    txid,
    lbtcId: lbtc.id,
    sats: sentSats,
    feeSats: sentSats - event.netSats,
    ...(applied.consumedAvg !== undefined ? { usdPerBtc: applied.consumedAvg } : {}),
    date: event.time !== undefined ? toLocalDate(new Date(event.time * 1000)) : toLocalDate(new Date()),
  }
  return {
    assets: assets.map((a) => {
      if (a.id === lbtc.id) {
        return {
          ...a,
          quantity: minusSats(a.quantity, sentSats),
          purchases: applied.purchases,
          avgPriceUsd: newQtySats > 0 ? (applied.avgPriceUsd ?? lbtc.avgPriceUsd) : undefined,
        }
      }
      if (a.id === onchain.id) return { ...a, liquidLinks: [...(a.liquidLinks ?? []), link].slice(-MAX_LIQUID_LINKS) }
      return a
    }),
  }
}

/**
 * Uma transferência ligada, com o rótulo do on-chain para o aviso. O
 * `label` é só texto da tela: a atribuição usa sats, data e `lbtcId`.
 */
export interface LinkedTransfer {
  /** Txid da entrada on-chain. */
  txid: string
  /** Ativo L-BTC de onde os sats saíram. */
  lbtcId: string
  /** Sats que saíram do Liquid (entrada + taxa). */
  sats: number
  /** YYYY-MM-DD local do bloco da entrada. */
  date: string
  /** Rótulo do ativo on-chain. */
  label: string
}

/** Todas as transferências ligadas do cofre, com o rótulo de cada on-chain. */
export function allLinkedTransfers(assets: Asset[]): LinkedTransfer[] {
  const out: LinkedTransfer[] = []
  for (const a of assets) {
    if (a.kind !== 'btc-onchain') continue
    for (const l of a.liquidLinks ?? []) {
      out.push({ txid: l.txid, lbtcId: l.lbtcId, sats: l.sats, date: l.date, label: a.label })
    }
  }
  return out
}

/**
 * Quais compras alimentaram cada transferência ligada, pela contabilidade
 * FIFO do app: a abertura primeiro, depois as compras mais velhas. Uma
 * compra com data depois da entrada não existia quando os sats saíram e
 * nunca é atribuída a ela; sem data, vale a ordem do FIFO. É uma leitura
 * dos lotes, não da cadeia: quando uma diminuição manual se mete entre
 * compras e ligações, a atribuição segue os lotes mais antigos consumidos.
 * Errar para o lado de avisar e desmarcar é melhor que deixar uma
 * marcação órfã: a entrada on-chain fica, e dá para marcar de novo.
 */
export function linkedPurchases(
  asset: Asset,
  links: LinkedTransfer[],
): { index: number; links: LinkedTransfer[] }[] {
  const mine = links.filter((l) => l.lbtcId === asset.id)
  const purchases = asset.purchases ?? []
  if (mine.length === 0 || purchases.length === 0) return []
  const totalLinked = mine.reduce((s, l) => s + l.sats, 0)
  const totalEntered = purchases.reduce((s, p) => s + p.sats, 0)
  // Abertura antes das ligações: saldo menos compras registradas, mais
  // o que as ligações tiraram — as diminuições manuais já comeram dela
  // primeiro, como no FIFO.
  let opening = Math.max(0, toSats(asset.quantity) + totalLinked - totalEntered)
  const lots = purchases
    .map((p, index) => ({ index, size: p.sats, date: p.date }))
    .sort((a, b) => (a.date ?? '9999-12-31').localeCompare(b.date ?? '9999-12-31') || a.index - b.index)
  const touched = new Map<number, LinkedTransfer[]>()
  const ordered = [...mine].sort((a, b) => a.date.localeCompare(b.date) || a.txid.localeCompare(b.txid))
  for (const link of ordered) {
    let left = link.sats
    const fromOpening = Math.min(left, opening)
    opening -= fromOpening
    left -= fromOpening
    for (const lot of lots) {
      if (left <= 0) break
      if (lot.size <= 0) continue
      if (lot.date !== undefined && lot.date > link.date) continue
      const take = Math.min(left, lot.size)
      lot.size -= take
      left -= take
      if (take > 0) {
        const list = touched.get(lot.index) ?? []
        list.push(link)
        touched.set(lot.index, list)
      }
    }
  }
  return [...touched.entries()]
    .map(([index, links]) => ({ index, links }))
    .sort((a, b) => a.index - b.index)
}

/** O que dá para corrigir numa compra: data, sats e DePix pago. */
export interface PurchasePatch {
  sats: number
  /** DePix pago; ausente é sem DePix. */
  depix?: number
  /** YYYY-MM-DD; ausente é sem data. */
  date?: string
}

/**
 * Edita uma compra registrada: data, sats e DePix pago. Editar sats
 * ajusta o saldo L-BTC pela diferença do que resta do lote — o que já
 * saiu (por ligação ou diminuição) não volta nem some duas vezes: o
 * resto do lote é o teto do ajuste. Editar DePix cobra ou devolve a
 * diferença no saldo DePix, com a mesma recusa da compra nova quando
 * falta saldo. A data nova move o marcador do dia no gráfico, como
 * numa compra nova; sem data, o marcador some. O preço guardado da
 * compra antiga fica congelado, como sempre desde a remoção do L/P, e
 * o médio guardado não é recalculado — a linha do médio aprox. só lê
 * os lotes que restam.
 */
export function editLbtcPurchase(
  assets: Asset[],
  lbtcId: string,
  index: number,
  patch: PurchasePatch,
): { assets: Asset[] } | { error: string } {
  const lbtc = assets.find((a) => a.id === lbtcId && a.kind === 'lbtc')
  const purchase = lbtc?.purchases?.[index]
  if (!lbtc || !purchase) return { error: 'Compra não encontrada' }
  if (!Number.isInteger(patch.sats) || patch.sats <= 0) return { error: 'Quantidade inválida' }
  if (patch.depix !== undefined && (!Number.isFinite(patch.depix) || patch.depix < 0)) return { error: 'DePix pago inválido' }
  const oldRemaining = remainingSatsOf(purchase)
  const consumed = Math.max(0, purchase.sats - oldRemaining)
  const newRemaining = Math.max(0, patch.sats - consumed)
  const deltaSats = newRemaining - oldRemaining
  const oldDepix = purchase.depix ?? 0
  const newDepix = patch.depix ?? 0
  const deltaDepix = newDepix - oldDepix
  if (deltaDepix > 0) {
    const depix = assets.find((a) => a.kind === 'depix')
    if (depix && deltaDepix > depix.quantity) {
      return { error: `DePix pago maior que o saldo DePix (${fmtQty(depix.quantity, 2)}).` }
    }
  }
  const { date: _date, depix: _depix, remainingSats: _remaining, ...kept } = purchase
  const next: LbtcPurchase = {
    ...kept,
    sats: patch.sats,
    ...(patch.date ? { date: patch.date } : {}),
    ...(newDepix > 0 ? { depix: newDepix } : {}),
    ...(newRemaining === patch.sats ? {} : { remainingSats: newRemaining }),
  }
  let out = assets.map((a) => {
    if (a.id !== lbtcId) return a
    return {
      ...a,
      quantity: (toSats(a.quantity) + deltaSats) / 1e8,
      purchases: (a.purchases ?? []).map((p, i) => (i === index ? next : p)),
    }
  })
  if (deltaDepix > 0) out = debitDepix(out, deltaDepix)
  else if (deltaDepix < 0) out = creditDepix(out, -deltaDepix)
  return { assets: out }
}

/**
 * Apaga uma compra registrada: o DePix pago volta ao saldo DePix e o
 * L-BTC perde só os sats que ainda restam do lote — os que já saíram
 * (on-chain, por ligação ou não) ficam onde estão. Se a compra
 * alimentou uma transferência ligada, a marcação é desfeita e a entrada
 * on-chain fica como entrada comum: nunca se apaga a entrada junto. O
 * médio guardado não é recalculado — a linha do médio aprox. só lê os
 * lotes que restam.
 */
export function deleteLbtcPurchase(
  assets: Asset[],
  lbtcId: string,
  index: number,
): { assets: Asset[] } | { error: string } {
  const lbtc = assets.find((a) => a.id === lbtcId && a.kind === 'lbtc')
  const purchase = lbtc?.purchases?.[index]
  if (!lbtc || !purchase) return { error: 'Compra não encontrada' }
  const remaining = remainingSatsOf(purchase)
  const linked = linkedPurchases(lbtc, allLinkedTransfers(assets)).find((x) => x.index === index)
  const unlinkTxids = new Set((linked?.links ?? []).map((l) => l.txid))
  let out = assets.map((a) => {
    if (a.id === lbtcId) {
      const purchases = (a.purchases ?? []).filter((_, i) => i !== index)
      return {
        ...a,
        quantity: Math.max(0, toSats(a.quantity) - remaining) / 1e8,
        purchases: purchases.length ? purchases : undefined,
      }
    }
    if (a.kind === 'btc-onchain' && (a.liquidLinks ?? []).some((l) => unlinkTxids.has(l.txid))) {
      const rest = (a.liquidLinks ?? []).filter((l) => !unlinkTxids.has(l.txid))
      return { ...a, liquidLinks: rest.length ? rest : undefined }
    }
    return a
  })
  if (purchase.depix) out = creditDepix(out, purchase.depix)
  return { assets: out }
}

/**
 * Desfaz a marcação: o L-BTC volta pelo que tinha saído e a entrada volta
 * ao preço de mercado na entrada (ou à correção manual, se houver). Os
 * sats devolvidos entram no saldo de abertura, ao custo que ficou guardado
 * no link — então o médio volta a ser o de antes da marcação. O registro
 * de compra não é tocado — ele continua lá, como estava. Link sem custo
 * guardado devolve só a quantidade; o médio fica como está.
 */
export function unlinkLiquidTransfer(assets: Asset[], onchainId: string, txid: string): Asset[] {
  const onchain = assets.find((a) => a.id === onchainId && a.kind === 'btc-onchain')
  const link = onchain?.liquidLinks?.find((l) => l.txid === txid)
  if (!onchain || !link) return assets
  // Devolve ao mesmo L-BTC de onde saiu; sem ele, ao primeiro que houver.
  const targetId = assets.some((x) => x.id === link.lbtcId && x.kind === 'lbtc')
    ? link.lbtcId
    : assets.find((x) => x.kind === 'lbtc')?.id
  return assets.map((a) => {
    if (a.id === onchain.id) {
      const rest = (a.liquidLinks ?? []).filter((l) => l.txid !== txid)
      return { ...a, liquidLinks: rest.length ? rest : undefined }
    }
    if (a.id === targetId) {
      const qtySats = toSats(a.quantity)
      const newQtySats = qtySats + link.sats
      // Sem custo guardado no link, não há como devolver o médio: a
      // quantidade volta e o médio fica como está.
      if (link.usdPerBtc === undefined) return { ...a, quantity: newQtySats / 1e8 }
      // Custo total que restou, mais os sats devolvidos ao custo do link.
      // Sem médio guardado e sem abertura, o total é só o dos lotes.
      // Compra sem custo conhecido não tem custo conhecido: o total dos
      // lotes também não — e a soma com indefinido seria NaN, não zero.
      const costKnown = (a.purchases ?? []).every((p) => remainingSatsOf(p) === 0 || p.usdPerBtc !== undefined)
      const lotsCost = costKnown
        ? (a.purchases ?? []).reduce((s, p) => s + (remainingSatsOf(p) / 1e8) * (p.usdPerBtc ?? 0), 0)
        : undefined
      const lotsSats = (a.purchases ?? []).reduce((s, p) => s + remainingSatsOf(p), 0)
      const openingSats = Math.max(0, qtySats - lotsSats)
      const oldTotal =
        a.avgPriceUsd !== undefined
          ? (qtySats / 1e8) * a.avgPriceUsd
          : openingSats === 0
            ? lotsCost
            : undefined
      const avg =
        oldTotal !== undefined && newQtySats > 0
          ? (oldTotal + (link.sats / 1e8) * link.usdPerBtc) / (newQtySats / 1e8)
          : undefined
      return { ...a, quantity: newQtySats / 1e8, avgPriceUsd: avg }
    }
    return a
  })
}
