import { historyCoverage } from './btc'
import { toLocalDate } from './format'
import { looksLikeLiquidTransfer } from './liquid'
import { btcPriceOn, isInflow } from './pl'
import type { Asset, BtcTxEvent, TxLabel } from './types'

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
  // Marcadores leem o rótulo final resolvido: própria (detectada ou
  // corrigida) não marca nada — antes, a detectada entre carteiras
  // marcava ponto cheio + anel no preço.
  const labelIndex = buildTxLabelIndex(assets)
  const own = resolveOwnTxids(assets)
  for (const asset of assets) {
    if (asset.kind !== 'btc-onchain') continue
    for (const e of asset.txHistory?.events ?? []) {
      if (!e.confirmed || e.time === undefined || e.netSats === 0) continue
      const cls = resolveTxClass(labelIndex, own, asset.id, e)
      if (cls === 'own' || cls === 'self') continue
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

/** Variação do primeiro preço da janela ao último, com o intervalo real que ela cobre; sem dois preços, nada. */
export function priceChange(points: BtcPricePoint[]): { last: number; pct: number; from: string; to: string } | undefined {
  const present = points.filter((p): p is BtcPricePoint & { price: number } => p.price !== null)
  if (present.length < 2) return undefined
  const first = present[0].price
  const last = present[present.length - 1].price
  return { last, pct: last / first - 1, from: present[0].date, to: present[present.length - 1].date }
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

/** Classe final de um evento: rótulo manual, detecção ou kind da cadeia. */
export type TxClass = TxLabel | BtcTxEvent['kind']

/** Índice dos rótulos manuais: txid → ativo → rótulo. */
export function buildTxLabelIndex(assets: Asset[]): Map<string, Map<string, TxLabel>> {
  const index = new Map<string, Map<string, TxLabel>>()
  for (const a of assets) {
    if (a.kind !== 'btc-onchain') continue
    for (const l of a.txLabels ?? []) {
      let perTxid = index.get(l.txid)
      if (!perTxid) {
        perTxid = new Map()
        index.set(l.txid, perTxid)
      }
      if (!perTxid.has(a.id)) perTxid.set(a.id, l.label)
    }
  }
  return index
}

/**
 * Transferências próprias detectadas que continuam próprias: uma correção
 * manual de compra ou recebimento numa das pernas tira o txid do conjunto
 * — as duas pernas são o mesmo fato, e a perna de envio volta a ler
 * "Saída". Um 'own' manual não tira: ele confirma a detecção.
 */
export function resolveOwnTxids(assets: Asset[]): Set<string> {
  const detected = detectOwnTransfers(assets)
  const inflow = new Set<string>()
  for (const a of assets) {
    if (a.kind !== 'btc-onchain') continue
    for (const l of a.txLabels ?? []) {
      if (l.label === 'buy' || l.label === 'received') inflow.add(l.txid)
    }
  }
  return new Set([...detected].filter((t) => !inflow.has(t)))
}

/**
 * O resolvedor único: a correção manual vence a detecção automática, que
 * vence o kind da cadeia — o mesmo em `btcPriceWindow`, `btcSatsSeries`
 * e nos Movimentos, senão o gráfico mente pela metade. Rótulo manual só
 * existe em perna de recebimento (a tela não oferece noutra); numa perna
 * de envio, só a suspensão da detecção se aplica.
 */
export function resolveTxClass(
  index: Map<string, Map<string, TxLabel>>,
  ownTxids: Set<string>,
  assetId: string,
  e: BtcTxEvent,
): TxClass {
  const labels = index.get(e.txid)
  const mine = labels?.get(assetId)
  const anyInflow = labels ? [...labels.values()].some((l) => l === 'buy' || l === 'received') : false
  if (e.kind === 'receive') {
    if (mine) {
      // Uma correção de entrada noutra perna vence o meu 'own'.
      if (mine === 'own' && anyInflow) return 'receive'
      return mine
    }
    if (anyInflow) return 'receive'
    if (ownTxids.has(e.txid)) return 'own'
    return 'receive'
  }
  if (anyInflow) return e.kind
  if (ownTxids.has(e.txid) && e.kind === 'send') return 'own'
  return e.kind
}

/** Inflow no gráfico (sobe) ou própria (quase plana): o que muda de lado. */
const inflowLike = (c: TxClass) => c === 'buy' || c === 'received' || c === 'receive'
const ownLike = (c: TxClass) => c === 'own' || c === 'self'

/** Trocar de uma classe para a outra redesenha o gráfico de sats. */
export function txClassChangesChart(from: TxClass, to: TxClass): boolean {
  return (inflowLike(from) && ownLike(to)) || (ownLike(from) && inflowLike(to))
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
  const labelIndex = buildTxLabelIndex(assets)
  const own = resolveOwnTxids(assets)
  return assets.some(
    (a) =>
      a.kind === 'btc-onchain' &&
      (a.txHistory?.events ?? []).some(
        (e) =>
          e.confirmed &&
          isInflow(e) &&
          resolveTxClass(labelIndex, own, a.id, e) !== 'own' &&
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

/** Cobertura confiável do histórico on-chain: parcial e primeiro dia coberto. */
export function onchainCoverage(assets: Asset[], now = new Date()): { partial: boolean; firstCovered?: string } {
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
  return { partial, firstCovered }
}

/** Saldo confirmado on-chain de um ativo, em sats: por endereço quando guardado, senão quantidade menos o pendente. */
export function confirmedSats(a: Asset): number {
  const counts = a.txHistory?.counts ?? []
  if (counts.length > 0 && counts.every((c) => c.chainSats !== undefined)) {
    return counts.reduce((s, c) => s + (c.chainSats ?? 0), 0)
  }
  const mempool = counts.reduce((s, c) => s + (c.mempoolSats ?? 0), 0)
  return Math.max(0, Math.round(a.quantity * 1e8) - mempool)
}

/** Estado do snapshot de patrimônio numa data. */
export type SnapshotState = 'ok' | 'no-price' | 'before-coverage' | 'no-series' | 'no-data'

export interface OnchainSnapshot {
  /** Sats on-chain confirmados no fim do dia; null quando não há número. */
  sats: number | null
  /** Total em US$ no dia; null sem preço. */
  usd: number | null
  /** Data do ponto de preço usado, quando vizinha (até 3 dias). */
  priceDate?: string
  state: SnapshotState
  /** Primeiro dia com cobertura confiável, quando há ativo parcial. */
  firstCovered?: string
  /** Algum on-chain com histórico parcial. */
  partial: boolean
  /** Transferência do Liquid por marcar: o número pode contar os sats duas vezes. */
  unlinkedLiquid: boolean
}

/**
 * O patrimônio on-chain numa data passada: sats confirmados no fim do dia
 * vezes o preço do dia da série guardada no cofre. Só on-chain — USDC,
 * L-BTC, Lightning e DePix ficam fora, porque o app não guarda o passado
 * deles. Sem rede: a série e os eventos já estão no cofre.
 *
 * Honestidade, regra a regra:
 * - A âncora é o saldo confirmado de hoje (chainSats), nunca a quantidade,
 *   que soma o mempool. O nível do dia é a âncora menos os deltas
 *   confirmados depois dele; o dia inclui os eventos dele.
 * - Própria de perna única vive na abertura, sem degrau — igual à série
 *   de sats. O par detectado soma as duas pernas e só a taxa desce, por
 *   isso reclassificar um par não move o nível, só o desdobramento.
 * - Ligada ao Liquid: só o lado on-chain conta; o L-BTC está fora.
 * - Antes do primeiro dia coberto com cobertura parcial, sem número: a
 *   abertura estaria inflada pelos eventos antigos que faltam. Com
 *   cobertura completa, antes do primeiro evento o nível é a abertura —
 *   zero sats, se não havia nada, é resposta, não falta de dado.
 * - Preço é o do dia, ou o vizinho até 3 dias com a data dita; sem preço
 *   nem a 3 dias, os sats com "sem preço" e o total em dólar some. Nunca
 *   interpolar. Sem série nenhuma no cofre, não há snapshot.
 */
export function onchainSnapshotAt(
  assets: Asset[],
  series: [string, number][] | undefined,
  date: string,
  now = new Date(),
): OnchainSnapshot {
  const today = toLocalDate(now)
  const { partial, firstCovered } = onchainCoverage(assets, now)
  const unlinkedLiquid = hasUnlinkedLiquidTransfer(assets)
  const base = { firstCovered, partial, unlinkedLiquid }
  const onchain = assets.filter((a) => a.kind === 'btc-onchain')
  const hasStake = onchain.some(
    (a) => a.quantity > 0 || (a.txHistory?.events.length ?? 0) > 0 || (a.txHistory?.counts ?? []).some((c) => c.chain > 0),
  )
  if (!hasStake || date > today) return { sats: null, usd: null, state: 'no-data', ...base }
  if (partial && firstCovered !== undefined && date < firstCovered) {
    return { sats: null, usd: null, state: 'before-coverage', ...base }
  }
  if (!series || series.length === 0) return { sats: null, usd: null, state: 'no-series', ...base }

  const labelIndex = buildTxLabelIndex(assets)
  const own = resolveOwnTxids(assets)
  const chainNow = onchain.reduce((s, a) => s + confirmedSats(a), 0)
  let after = 0
  for (const a of onchain) {
    for (const e of a.txHistory?.events ?? []) {
      if (!e.confirmed || e.time === undefined || e.netSats === 0) continue
      if (toLocalDate(new Date(e.time * 1000)) <= date) continue
      const cls = resolveTxClass(labelIndex, own, a.id, e)
      // Própria de perna única vive na abertura, sem degrau.
      if (cls === 'own' && e.kind === 'receive' && !own.has(e.txid)) continue
      after += e.netSats
    }
  }
  const level = chainNow - after
  // Nível negativo é reconstrução que não fecha (divergência de saldo):
  // sem número, com o mesmo aviso da cobertura.
  if (level < 0) return { sats: null, usd: null, state: 'before-coverage', ...base }

  const price = btcPriceOn(series, date, today)
  if ('error' in price) return { sats: level, usd: null, state: 'no-price', ...base }
  return {
    sats: level,
    usd: (level / 1e8) * price.usd,
    ...(price.date !== date ? { priceDate: price.date } : {}),
    state: 'ok',
    ...base,
  }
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
 * - Transferência própria (na mesma carteira, entre cadastradas ou
 *   corrigida à mão) anula por construção: sai de um lado, entra no
 *   outro, só a taxa desce. No scrub ela lê `própria carteira`, nunca
 *   compra. Uma própria de perna única (a outra carteira não está no
 *   app) não desenha degrau: os sats já eram teus e vivem na abertura.
 *   A correção manual vence a detecção; compra e recebimento sobem
 *   igual, só o nome muda.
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
  const labelIndex = buildTxLabelIndex(assets)
  const own = resolveOwnTxids(assets)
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
      const cls = resolveTxClass(labelIndex, own, a.id, e)
      if (e.netSats > 0 && linked.has(e.txid)) {
        // Ligada ganha da correção: a ligação já baixou o L-BTC, e a
        // correção fica dormente até desfazer a marcação.
        d.linkedInSats += e.netSats
      } else if (cls === 'own' || cls === 'self') {
        d.own = true
        // Perna única de própria (sem envio gémeo no app): os sats já
        // eram teus — vivem na abertura, sem degrau. O par detectado
        // soma as duas pernas e só a taxa desce, como antes.
        if (!(cls === 'own' && e.kind === 'receive' && !own.has(e.txid))) {
          d.ownNetSats += e.netSats
        }
      } else if (e.netSats > 0) {
        d.inSats += e.netSats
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
  const { partial, firstCovered } = onchainCoverage(assets, now)
  const today = toLocalDate(now)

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

/** Variação do primeiro total da janela ao último, com o intervalo real que ela cobre; sem dois totais, nada. */
export function satsChange(points: SatsPoint[]): { last: number; delta: number; from: string; to: string } | undefined {
  const present = points.filter((p): p is SatsPoint & { total: number } => p.total !== null)
  if (present.length < 2) return undefined
  return {
    last: present[present.length - 1].total,
    delta: present[present.length - 1].total - present[0].total,
    from: present[0].date,
    to: present[present.length - 1].date,
  }
}
