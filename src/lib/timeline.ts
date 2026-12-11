import { historyCoverage } from './btc'
import { toLocalDate } from './format'
import { looksLikeLiquidTransfer } from './liquid'
import { isInflow } from './pl'
import type { Asset, BtcTxEvent } from './types'

export interface BtcPricePoint {
  /** YYYY-MM-DD local. */
  date: string
  /** BTC/USD do dia; `null` é buraco da série, nunca preço inventado. */
  price: number | null
  /** Sats que entraram on-chain no dia (0 sem entrada). */
  inSats: number
  /** Sats que saíram on-chain no dia, em número positivo (0 sem saída). */
  outSats: number
  /** Sats de compras manuais com data neste dia (0 sem compra). */
  manualInSats: number
  /** Origem das compras manuais do dia, ex. "L-BTC"; ausente sem compra. */
  manualLabel?: string
}

/**
 * O único gráfico da home: preço do BTC com os movimentos on-chain marcados.
 *
 * A linha é a série diária BTC/USD que já mora no cofre (a
 * completa da mempool reduzida a um ponto por dia, nenhuma consulta nova,
 * nada de intradiário); os marcadores vêm do histórico on-chain já em cache
 * e das compras manuais com data. O
 * casamento dia a dia acontece aqui, no aparelho, então nenhum servidor
 * fica sabendo em que dias as moedas chegaram. Responde a pergunta que
 * nenhum app genérico responde: comprei bem, ou comprei no topo?
 *
 * Honestidade, regra a regra:
 * - Um ponto por dia do calendário. Dia sem preço na série é `null` e a
 *   linha para ali (ver chart.ts); não se estica o preço de ontem. Só o
 *   vazio antes do primeiro dado é cortado, para série curta não virar um
 *   ponto perdido na borda.
 * - O preço atual já buscado entra no dia em que foi buscado, por cima do
 *   ponto diário desse dia: preço de hoje se foi buscado hoje, nunca um
 *   preço velho com cara de hoje.
 * - Entrada é recebimento externo ou mistura com líquido positivo; saída é
 *   envio ou mistura com líquido negativo. A
 *   cadeia não sabe se a saída foi venda, pagamento ou transferência
 *   própria, então ela ganha marca própria e discreta, nunca cara de
 *   compra. Transferência para si mesmo não marca nada: só a taxa saiu, e
 *   a lista de movimentos do detalhe já conta isso.
 * - Compra manual (L-BTC) com data marca o dia com o mesmo ponto claro da
 *   entrada on-chain; sem data, não marca — nunca um dia inventado. A
 *   abertura, sem data por definição, também não marca.
 * - Vários ativos on-chain e vários movimentos no mesmo dia somam por tipo,
 *   sem líquido que esconda uma entrada atrás de uma saída. Sem
 *   confirmação fica fora: pode sumir ou trocar de txid.
 * - Movimento em dia sem preço fica no ponto (o dedo lê os sats e a falta
 *   do preço), só não ganha marcador, porque não há linha onde pendurar.
 *
 * Menos de dois preços na janela, vazio: um ponto só não é linha, e a tela
 * mostra o estado curto em vez de gráfico inventado. Os registros diários do patrimônio continuam gravando
 * quietos para o Acúmulo; só perderam o gráfico da home, que com dois
 * registros desenhava uma rampa com cara de enriquecimento.
 */
export function btcPriceWindow(
  series: [string, number][] | undefined,
  assets: Asset[],
  days: number,
  current?: { usd: number; at: string },
  now = new Date(),
): BtcPricePoint[] {
  const prices = new Map((series ?? []).filter(([, v]) => Number.isFinite(v) && v > 0))
  if (current && Number.isFinite(current.usd) && current.usd > 0) {
    prices.set(toLocalDate(new Date(current.at)), current.usd)
  }

  const moves = new Map<string, { inSats: number; outSats: number }>()
  for (const asset of assets) {
    if (asset.kind !== 'btc-onchain') continue
    for (const e of asset.txHistory?.events ?? []) {
      if (!e.confirmed || e.time === undefined || e.kind === 'self' || e.netSats === 0) continue
      const date = toLocalDate(new Date(e.time * 1000))
      const day = moves.get(date) ?? { inSats: 0, outSats: 0 }
      if (e.netSats > 0) day.inSats += e.netSats
      else day.outSats += -e.netSats
      moves.set(date, day)
    }
  }

  // Compras manuais com data marcam o dia em que aconteceram; sem data
  // não há dia para marcar. Só os sats que entraram naquele dia — o que
  // restou do lote é conta de custo, não de calendário.
  const manual = new Map<string, { sats: number; labels: string[] }>()
  for (const asset of assets) {
    if (asset.kind !== 'lbtc') continue
    for (const p of asset.purchases ?? []) {
      if (!p.date || !(p.sats > 0)) continue
      const day = manual.get(p.date) ?? { sats: 0, labels: [] as string[] }
      day.sats += p.sats
      if (!day.labels.includes('L-BTC')) day.labels.push('L-BTC')
      manual.set(p.date, day)
    }
  }

  // `days` é o intervalo: 7 dias são o dia de uma semana atrás até hoje.
  const points: BtcPricePoint[] = []
  for (let i = days; i >= 0; i--) {
    const date = toLocalDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() - i))
    const m = manual.get(date)
    points.push({
      date,
      price: prices.get(date) ?? null,
      ...(moves.get(date) ?? { inSats: 0, outSats: 0 }),
      manualInSats: m?.sats ?? 0,
      manualLabel: m?.labels.join(' · '),
    })
  }
  if (points.filter((p) => p.price !== null).length < 2) return []
  const first = points.findIndex((p) => p.price !== null || p.inSats > 0 || p.outSats > 0 || p.manualInSats > 0)
  return points.slice(first)
}

/** Variação do primeiro preço da janela ao último; sem dois preços, nada. */
export function priceChange(points: BtcPricePoint[]): { last: number; pct: number } | undefined {
  const present = points.filter((p): p is BtcPricePoint & { price: number } => p.price !== null)
  if (present.length < 2) return undefined
  const first = present[0].price
  const last = present[present.length - 1].price
  return { last, pct: last / first - 1 }
}

/**
 * Transferência própria entre carteiras cadastradas: o mesmo txid é
 * envio num ativo on-chain e recebimento noutro. Junção pura por txid,
 * zero dado novo: a cadeia já guarda os dois lados, só não os ligava.
 * Dentro de um ativo só há um evento por txid, então a interseção é
 * sempre entre ativos. Sem confirmação fica fora, como tudo o resto.
 */
export function detectOwnTransfers(assets: Asset[]): Set<string> {
  const sends = new Set<string>()
  const receives = new Set<string>()
  for (const a of assets) {
    if (a.kind !== 'btc-onchain') continue
    for (const e of a.txHistory?.events ?? []) {
      if (!e.confirmed) continue
      if (e.kind === 'send') sends.add(e.txid)
      else if (e.kind === 'receive') receives.add(e.txid)
    }
  }
  return new Set([...sends].filter((t) => receives.has(t)))
}

/** Um recebimento ou envio que é a outra perna de uma transferência própria detectada. */
export function isOwnTransferLeg(e: BtcTxEvent, ownTxids: Set<string>): boolean {
  return ownTxids.has(e.txid) && (e.kind === 'receive' || e.kind === 'send')
}

/**
 * Transferência do Liquid por marcar: entrada confirmada, sem marcação,
 * com valor parecido com o saldo L-BTC — a mesma sugestão que os
 * Movimentos já mostram. Até marcar, o patrimônio conta os sats duas
 * vezes (no on-chain e no L-BTC), e a série também. Transferência
 * própria detectada não é do Liquid: veio da outra carteira cadastrada.
 */
export function hasUnlinkedLiquidTransfer(assets: Asset[]): boolean {
  const lbtc = assets.find((a) => a.kind === 'lbtc')
  const lbtcSats = lbtc ? Math.round(lbtc.quantity * 1e8) : 0
  if (lbtcSats <= 0) return false
  const own = detectOwnTransfers(assets)
  return assets.some(
    (a) =>
      a.kind === 'btc-onchain' &&
      (a.txHistory?.events ?? []).some(
        (e) =>
          e.confirmed &&
          isInflow(e) &&
          !own.has(e.txid) &&
          !(a.liquidLinks ?? []).some((l) => l.txid === e.txid) &&
          looksLikeLiquidTransfer(e.netSats, lbtcSats),
      ),
  )
}

/** Pernas de um dia na série de sats, para o scrub desdobrado. */
export interface SatsDayLegs {
  /** Entrada on-chain externa (fora própria e fora Liquid ligada). */
  inSats: number
  /** Entrada on-chain vinda do Liquid (ligada). */
  linkedInSats: number
  /** Saída on-chain externa. */
  outSats: number
  /** Compras L-BTC com data. */
  lbtcInSats: number
  /** Saída do L-BTC por transferência ligada. */
  lbtcOutSats: number
  /** Líquido das transferências próprias do dia (≤ 0: só a taxa). */
  ownNetSats: number
  /** Alguma transferência própria no dia, mesmo com taxa zero. */
  own: boolean
}

const emptyLegs = (): SatsDayLegs => ({
  inSats: 0,
  linkedInSats: 0,
  outSats: 0,
  lbtcInSats: 0,
  lbtcOutSats: 0,
  ownNetSats: 0,
  own: false,
})

/** Um dia na série de sats. */
export interface SatsPoint {
  /** YYYY-MM-DD local. */
  date: string
  /** Total (on-chain + L-BTC) no fim do dia; null antes do primeiro ponto confiável. */
  total: number | null
  legs: SatsDayLegs
}

export interface SatsSeries {
  /** Um ponto por dia da janela; total null antes do primeiro ponto confiável. */
  points: SatsPoint[]
  /** Total de sats (on-chain + L-BTC) agora; Lightning fora. */
  totalNow: number
  /** Algum on-chain com histórico parcial: a linha só começa no primeiro ponto coberto. */
  partial: boolean
  /** Transferência do Liquid por marcar: o total pode contar 2×. */
  unlinkedLiquid: boolean
}

/** Líquido do dia: as pernas somam, nunca se escondem atrás de líquido. */
const netOf = (l: SatsDayLegs) =>
  l.inSats + l.linkedInSats - l.outSats + l.lbtcInSats - l.lbtcOutSats + l.ownNetSats

const shiftDate = (date: string, days: number) => {
  const d = new Date(`${date}T12:00:00`)
  return toLocalDate(new Date(d.getFullYear(), d.getMonth(), d.getDate() + days))
}

/**
 * A quantidade total de Bitcoin em sats ao longo do tempo — on-chain
 * confirmado mais L-BTC registrado com data. Zero preço, zero estimativa:
 * a linha é a soma dos eventos, e só deles.
 *
 * Honestidade, regra a regra:
 * - Um ponto por dia do calendário. O nível do dia é a abertura mais os
 *   deltas até ele; a abertura é o resíduo (saldo de hoje menos deltas
 *   datados) — saldo que já existia, compras sem data e ajustes sem
 *   registro vivem nela, sem degrau inventado.
 * - Compras L-BTC com data sobem no dia; sem data, fora da série.
 *   Transferência ligada: a entrada on-chain sobe e o L-BTC desce pelos
 *   sats originais que saíram, no dia da entrada — líquido −taxa, quase
 *   plana. Nunca `remainingSats`: o FIFO já consumiu o lote ao ligar.
 * - Transferência própria (na mesma carteira ou entre cadastradas)
 *   anula por construção: sai de um lado, entra no outro, só a taxa
 *   desce. No scrub ela lê `própria carteira`, nunca compra.
 * - Lightning fora da série: sem histórico datado, somá-lo seria
 *   inventar passado. O total de agora também não o inclui — senão o
 *   cabeçalho e o fim da linha discordariam.
 * - Cobertura parcial: o backfill vai do mais novo ao mais velho, então
 *   o que falta é sempre antigo. A linha só começa no evento confirmado
 *   mais velho conhecido de um ativo parcial; o trecho anterior não é
 *   desenhado como história. Sem cache, o ativo não é parcial — o saldo
 *   dele vive na abertura, como o saldo que já existia.
 * - Abertura negativa (deltas datados somam mais que o saldo de hoje —
 *   transferência do Liquid por ligar, ou diminuição manual sem
 *   registro): o nível não desce abaixo de zero. Os dias negativos são
 *   buraco, e a linha começa no primeiro dia com nível ≥ 0; o aviso de
 *   Liquid por marcar diz o porquê.
 * - Sem deltas datados, série vazia: um total sem evento não é linha, e
 *   a tela mostra o estado curto em vez de um plano inventado.
 */
export function btcSatsSeries(assets: Asset[], days: number | 'all', now = new Date()): SatsSeries {
  const own = detectOwnTransfers(assets)
  const deltas = new Map<string, SatsDayLegs>()
  const day = (date: string) => {
    const d = deltas.get(date) ?? emptyLegs()
    deltas.set(date, d)
    return d
  }

  const linked = new Set<string>()
  for (const a of assets) {
    if (a.kind !== 'btc-onchain') continue
    for (const l of a.liquidLinks ?? []) {
      linked.add(l.txid)
      day(l.date).lbtcOutSats += l.sats
    }
  }

  for (const a of assets) {
    if (a.kind !== 'btc-onchain') continue
    for (const e of a.txHistory?.events ?? []) {
      if (!e.confirmed || e.time === undefined || e.netSats === 0) continue
      const d = day(toLocalDate(new Date(e.time * 1000)))
      if (isOwnTransferLeg(e, own) || e.kind === 'self') {
        d.own = true
        d.ownNetSats += e.netSats
      } else if (e.netSats > 0) {
        if (linked.has(e.txid)) d.linkedInSats += e.netSats
        else d.inSats += e.netSats
      } else {
        d.outSats += -e.netSats
      }
    }
  }

  for (const a of assets) {
    if (a.kind !== 'lbtc') continue
    for (const p of a.purchases ?? []) {
      if (!p.date || !(p.sats > 0)) continue
      day(p.date).lbtcInSats += p.sats
    }
  }

  const totalNow = assets.reduce(
    (s, a) => s + (a.kind === 'btc-onchain' || a.kind === 'lbtc' ? Math.round(a.quantity * 1e8) : 0),
    0,
  )
  const unlinkedLiquid = hasUnlinkedLiquidTransfer(assets)

  // Primeiro dia coberto de forma confiável, entre os ativos parciais.
  let partial = false
  let firstCovered: string | undefined
  const today = toLocalDate(now)
  for (const a of assets) {
    if (a.kind !== 'btc-onchain') continue
    const events = a.txHistory?.events ?? []
    const hasStake =
      a.quantity > 0 || events.length > 0 || (a.txHistory?.counts ?? []).some((c) => c.chain > 0)
    if (!hasStake || !historyCoverage(a.txHistory)?.partial) continue
    partial = true
    const times = events.filter((e) => e.confirmed && e.time !== undefined).map((e) => e.time as number)
    const boundary = times.length ? toLocalDate(new Date(Math.min(...times) * 1000)) : today
    if (firstCovered === undefined || boundary > firstCovered) firstCovered = boundary
  }

  const dates = [...deltas.keys()].sort()
  if (dates.length === 0) return { points: [], totalNow, partial, unlinkedLiquid }
  const windowStart = days === 'all' ? shiftDate(dates[0], -1) : shiftDate(today, -days)

  const totalDeltas = dates.reduce((s, d) => s + netOf(deltas.get(d) as SatsDayLegs), 0)
  let level = totalNow - totalDeltas
  for (const d of dates) {
    if (d < windowStart) level += netOf(deltas.get(d) as SatsDayLegs)
    else break
  }
  const points: SatsPoint[] = []
  let d = windowStart
  while (d <= today) {
    const legs = deltas.get(d)
    if (legs) level += netOf(legs)
    const covered = firstCovered === undefined || d >= firstCovered
    points.push({ date: d, total: covered && level >= 0 ? level : null, legs: legs ?? emptyLegs() })
    d = shiftDate(d, 1)
  }
  return { points, totalNow, partial, unlinkedLiquid }
}

/** Variação do primeiro total da janela ao último; sem dois totais, nada. */
export function satsChange(points: SatsPoint[]): { last: number; delta: number } | undefined {
  const present = points.filter((p): p is SatsPoint & { total: number } => p.total !== null)
  if (present.length < 2) return undefined
  return { last: present[present.length - 1].total, delta: present[present.length - 1].total - present[0].total }
}
