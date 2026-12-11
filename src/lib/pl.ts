/**
 * Custo do BTC on-chain e das compras, para a linha do médio aprox. do
 * gráfico — só ela: não há mais L/P no app. Quantidades e datas vêm da
 * cadeia; o preço de cada entrada é o mercado na entrada (estimativa),
 * a correção manual do preço pago, quando existe, o custo carregado
 * de um link antigo do Liquid, ou o custo carregado da origem numa
 * transferência própria entre carteiras cadastradas. Nada aqui vai para a rede: a série de
 * preços é ampla e o casamento de datas acontece no aparelho, então
 * nenhum servidor fica sabendo em que dias as moedas chegaram.
 *
 * Custo médio, com duas pilhas: sats com preço e sats sem preço. Entrada sem
 * preço (anterior à série, por exemplo) fica fora da linha,
 * nunca vira custo zero. Saída reduz as duas pilhas na proporção e
 * o custo junto; taxa de transferência própria reduz a quantidade e mantém
 * o custo. Não há L/P realizado: a cadeia não sabe se a saída foi venda,
 * pagamento ou transferência para outra carteira própria, e inventar o
 * valor recebido seria mentira. Também não é ferramenta de imposto.
 */
import { toLocalDate } from './format'
import type { Asset, BtcMarketPoint, BtcTxEvent } from './types'

export interface PricedReceive {
  event: BtcTxEvent
  /** YYYY-MM-DD local do bloco. */
  date: string
  /** Preço usado por BTC, em USD; ausente = sem preço. */
  priceUsd?: number
  /** Veio da correção manual, não do mercado na entrada. */
  corrected: boolean
  /** Veio do Liquid: custo carregado das compras, não mercado na entrada. */
  linked: boolean
  /** Veio de transferência própria: custo carregado da origem, não mercado na entrada. */
  carried: boolean
}

export interface CostBasis {
  pricedSats: number
  unpricedSats: number
  costUsd: number
  receives: PricedReceive[]
  /** Alguma entrada com preço ainda usa o mercado na entrada. */
  estimated: boolean
  /** Saída maior que o saldo conhecido: histórico truncado ou incompleto. */
  incomplete: boolean
  /**
   * Custo médio por BTC na hora de cada envio próprio (txid → USD/BTC),
   * para a perna que recebe carregar o custo da origem em vez do mercado
   * do dia. Vazio sem transferência própria.
   */
  ownSendCost: Map<string, number>
}

/**
 * Preço do dia numa série diária local, para o câmbio: ponto mais recente até
 * 3 dias antes. Antes do começo não há preço, em vez de esticar o primeiro.
 */
export function priceOn(series: [string, number][], date: string): number | undefined {
  let best: [string, number] | undefined
  for (const p of series) if (p[0] <= date && (!best || p[0] > best[0])) best = p
  if (!best) return undefined
  const days = (Date.parse(date) - Date.parse(best[0])) / 864e5
  return days <= 3 ? best[1] : undefined
}

/** Entrada de moedas: recebimento externo, ou mistura com líquido positivo. */
export const isInflow = (e: BtcTxEvent) => (e.kind === 'receive' || e.kind === 'mixed') && e.netSats > 0

const DAY = 86_400

/**
 * Mercado na entrada, na série crua completa: o ponto mais próximo da hora
 * do bloco, desde que os pontos que cercam a entrada estejam a no máximo
 * 8 dias um do outro. A folga é a da própria fonte, medida em 2026-12-10:
 * semanal de 2010 até fevereiro de 2022, diária até o fim de 2022 e de hora
 * em hora depois, sem buraco maior que 7 dias. Buraco maior que isso, ou
 * entrada antes do primeiro ponto, fica sem preço em vez de ganhar um preço
 * de outra época. Depois do último ponto, só até 24 horas: cobre a entrada
 * confirmada entre a última hora da série e a busca, sem esticar série velha.
 * Empate fica com o ponto anterior. Continua sendo mercado na entrada, não
 * preço pago: a hora do bloco é a do minerador e a compra pode ser de outro dia.
 */
export function marketPriceAt(points: BtcMarketPoint[], time: number): BtcMarketPoint | undefined {
  if (!points.length || time < points[0].time) return undefined
  let lo = 0
  let hi = points.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (points[mid].time <= time) lo = mid + 1
    else hi = mid
  }
  const before = points[lo - 1]
  const after = points[lo]
  if (!after) return time - before.time <= DAY ? before : undefined
  if (after.time - before.time > 8 * DAY) return undefined
  return time - before.time <= after.time - time ? before : after
}

/**
 * Casa a série crua com as entradas confirmadas e devolve os ativos com só o
 * ponto de cada entrada guardado. A série de horas morre aqui, em memória.
 * Correção manual não é tocada e continua vencendo na conta; entrada que a
 * série nova não cobre perde o mercado velho, em vez de ele passar por novo.
 */
export function matchMarketPrices(assets: Asset[], points: BtcMarketPoint[]): Asset[] {
  if (!points.length) return assets
  return assets.map((asset) => {
    if (asset.kind !== 'btc-onchain' || !asset.txHistory) return asset
    const events = asset.txHistory.events.map((event) => {
      if (!event.confirmed || event.time === undefined || !isInflow(event)) return event
      const point = marketPriceAt(points, event.time)
      return { ...event, marketUsd: point?.usd, marketTime: point?.time }
    })
    return { ...asset, txHistory: { ...asset.txHistory, events } }
  })
}

/**
 * Custo do ativo a partir do histórico em cache, ou nada sem histórico
 * confirmado. Sem confirmação fica fora: pode sumir ou trocar de txid.
 *
 * `opts.ownTxids` é o conjunto de transferências próprias detectadas
 * (ver `resolveOwnTxids`): a perna que recebe carrega o custo da origem
 * (`opts.originCost`, txid → USD/BTC) em vez do mercado do dia — a
 * transferência não muda o custo de quem já era teu, só move os sats de
 * carteira. Correção manual e link do Liquid continuam vencendo o custo
 * carregado. Sem custo na origem (tudo sem preço lá), cai no mercado.
 */
export function btcCostBasis(
  asset: Asset,
  btcUsd: [string, number][] = [],
  usdcBrl: [string, number][] = [],
  opts: { ownTxids?: Set<string>; originCost?: Map<string, number> } = {},
): CostBasis | undefined {
  const events = (asset.txHistory?.events ?? [])
    .filter((e) => e.confirmed && e.time !== undefined)
    .sort((a, b) => (a.time ?? 0) - (b.time ?? 0) || (a.blockHeight ?? 0) - (b.blockHeight ?? 0) || a.txid.localeCompare(b.txid))
  if (!events.length) return undefined

  const corrections = new Map((asset.txPrices ?? []).map((c) => [c.txid, c]))
  // Entrada marcada como vinda do Liquid carrega o custo das compras, não
  // o preço do dia da transferência. A correção manual continua vencendo.
  const links = new Map((asset.liquidLinks ?? []).map((l) => [l.txid, l]))
  const receives: PricedReceive[] = []
  const ownSendCost = new Map<string, number>()
  let pricedSats = 0
  let unpricedSats = 0
  let costUsd = 0
  let incomplete = false

  /** Tira sats das duas pilhas na proporção; `keepCost` é a taxa própria. */
  const outflow = (sats: number, keepCost: boolean) => {
    const total = pricedSats + unpricedSats
    if (sats > total) incomplete = true
    const removed = Math.min(Math.max(sats, 0), total)
    if (!total || !removed) return
    const pricedRemoved = (removed * pricedSats) / total
    if (!keepCost && pricedSats > 0) costUsd *= (pricedSats - pricedRemoved) / pricedSats
    pricedSats -= pricedRemoved
    unpricedSats -= removed - pricedRemoved
    if (pricedSats < 1e-6) {
      pricedSats = 0
      if (!keepCost) costUsd = 0
    }
    if (unpricedSats < 1e-6) unpricedSats = 0
  }

  for (const event of events) {
    if (isInflow(event)) {
      const date = toLocalDate(new Date((event.time ?? 0) * 1000))
      const c = corrections.get(event.txid)
      // Correção antiga em real tem a data do bloco: converte pelo câmbio
      // daquele dia, se a série cobre. Sem câmbio, não inventa.
      const fx = priceOn(usdcBrl, date)
      const corrected = c?.usd ?? (c?.brl && fx ? c.brl / fx : undefined)
      // Correção que não converte não é substituída por estimativa em silêncio.
      // Sem correção: o custo carregado do Liquid, se a entrada foi marcada;
      // senão o ponto da hora casado na busca completa, e a entrada que
      // chegou depois dela usa a diária guardada até a próxima busca.
      const link = links.get(event.txid)
      const daily = btcPriceOn(btcUsd, date, date)
      // Correção manual existe mas não converte: fica sem preço, e nem o
      // custo ligado, nem o carregado da origem, nem o mercado entram por
      // cima em silêncio.
      const origin = opts.ownTxids?.has(event.txid) ? opts.originCost?.get(event.txid) : undefined
      const priceUsd = corrected ?? (c ? undefined : (link?.usdPerBtc ?? origin ?? (event.marketUsd ?? ('error' in daily ? undefined : daily.usd))))
      receives.push({
        event,
        date,
        priceUsd,
        corrected: corrected !== undefined,
        linked: link !== undefined && corrected === undefined && !c,
        // Carregado só quando o preço veio mesmo da origem: correção sem
        // conversão deixa sem preço, e o link vence o carregado.
        carried: priceUsd !== undefined && priceUsd === origin,
      })
      if (priceUsd) {
        pricedSats += event.netSats
        costUsd += (event.netSats / 1e8) * priceUsd
      } else {
        unpricedSats += event.netSats
      }
    } else if (event.kind === 'self') {
      outflow(-event.netSats, true)
    } else if (event.netSats < 0) {
      // Envio próprio: os sats que saem carregam o médio da pilha com
      // preço na hora — é o custo que a perna que recebe vai carregar.
      // Sem pilha com preço, não há custo para carregar e a perna cai no
      // mercado. A média não muda com a saída (proporcional), só com
      // entrada nova — por isso o valor da hora vale para a transferência.
      if (opts.ownTxids?.has(event.txid) && pricedSats > 0) {
        ownSendCost.set(event.txid, costUsd / (pricedSats / 1e8))
      }
      // Envio (troco já descontado) ou mistura com líquido negativo.
      outflow(-event.netSats, false)
    }
  }

  return {
    pricedSats,
    unpricedSats,
    costUsd,
    receives,
    // Custo ligado do Liquid e custo carregado da origem são reais, não
    // estimativa de mercado.
    estimated: receives.some((r) => r.priceUsd && !r.corrected && !r.linked && !r.carried),
    incomplete,
    ownSendCost,
  }
}

/** Preço do BTC em dólar no dia escolhido, ou por que não há. */
export type BtcDayPrice = { usd: number; date: string } | { error: 'invalida' | 'futura' | 'sem-preco' }

/**
 * O dia da compra a pessoa acha no app da carteira; o preço do BTC em dólar
 * naquele dia, não — ainda mais tendo comprado em real. O preço sai da série
 * ampla BTC/USD já guardada no aparelho, casada aqui dentro: nenhuma consulta
 * por data, nenhum servidor fica sabendo o dia. A diária completa é semanal
 * nos anos velhos, então vale o ponto mais próximo até 3 dias, com a data
 * dele devolvida para a tela dizer qual preço usou; empate fica com o
 * anterior. Antes do começo da série, em buraco maior ou em dia futuro, não
 * inventa preço: o campo manual continua lá. É preço de mercado do dia, não
 * o pago, por isso quem chama deixa o número editável.
 */
export function btcPriceOn(btcUsd: [string, number][] = [], date: string, today = toLocalDate(new Date())): BtcDayPrice {
  const parsed = new Date(`${date}T00:00:00Z`)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
    return { error: 'invalida' }
  }
  if (date > today) return { error: 'futura' }
  const days = (d: string) => Math.abs(Date.parse(date) - Date.parse(d)) / 864e5
  let first: string | undefined
  let best: [string, number] | undefined
  for (const p of btcUsd) {
    if (p[1] <= 0) continue
    if (!first || p[0] < first) first = p[0]
    if (!best || days(p[0]) < days(best[0]) || (days(p[0]) === days(best[0]) && p[0] < best[0])) best = p
  }
  if (!first || !best || date < first || days(best[0]) > 3) return { error: 'sem-preco' }
  return { usd: best[1], date: best[0] }
}
