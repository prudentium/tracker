import type { Snapshot } from './types'

/**
 * Acúmulo a partir dos registros diários, sem enfeitar o que falta.
 *
 * Mês sem registro é `null`, não zero. Mês cujo registro anterior é de
 * antes do mês passado carrega o buraco junto e diz isso (`gap`), em vez de
 * fingir que tudo aconteceu naquele mês. O primeiro mês só conta do
 * primeiro registro (`partial`). Ritmo é o que houve num intervalo dito em
 * dias — nunca previsão de quando a meta chega. A variação conta só os
 * ativos que continuam: carteira cadastrada no mês é abertura, não
 * acúmulo; sem composição nos registros, o mês diz "sem detalhe por
 * carteira" em vez de inventar.
 */

export interface AccumulationMonth {
  /** YYYY-MM */
  month: string
  /** Variação de sats de bitcoin; `null` = nenhum registro no mês. */
  sats: number | null
  /** Sem registro anterior: conta só do primeiro registro do mês. */
  partial: boolean
  /** O registro anterior é de antes do mês passado; a variação cobre o buraco. */
  gap: boolean
  current: boolean
  /**
   * A variação mistura cadastro de carteira com acúmulo e não dá para
   * separar: um dos registros não tem composição, ou o mês é o primeiro
   * com mais de um registro sem ela. A tela diz "sem detalhe por
   * carteira" em vez de inventar acúmulo.
   */
  unattributed?: boolean
}

export interface SatsRecord {
  date: string
  sats: number
  /** Composição por ativo no dia; ausente em registro antigo. */
  byAsset?: { id: string; btcSats: number }[]
}

const dayMs = 864e5
const at = (date: string) => Date.parse(`${date}T12:00:00Z`)

/** Registros com sats de bitcoin, em ordem; registro antigo sem o campo fica fora. */
export function satsRecords(snapshots: Snapshot[]): SatsRecord[] {
  return snapshots
    .filter((s): s is Snapshot & { btcSats: number } => s.btcSats !== undefined)
    .map((s) => ({ date: s.date, sats: s.btcSats, ...(s.byAsset ? { byAsset: s.byAsset } : {}) }))
    .sort((a, b) => a.date.localeCompare(b.date))
}

/**
 * Variação de um registro ao outro contando só os ativos que continuam:
 * a primeira aparição de um ativo é abertura — saldo que já existia —,
 * não acúmulo do mês. Ativo que sumiu (apagado ou zerado) conta a saída.
 * Sem composição num dos lados, não dá para atribuir: `undefined`, e o
 * mês diz isso em vez de inventar. Um só registro comparado consigo
 * mesmo é zero, com ou sem composição — não há variação para atribuir.
 */
function attributableDelta(from: SatsRecord, to: SatsRecord): number | undefined {
  if (from === to) return 0
  if (!from.byAsset || !to.byAsset) return undefined
  const before = new Map(from.byAsset.map((e) => [e.id, e.btcSats]))
  let delta = 0
  for (const e of to.byAsset) {
    const prev = before.get(e.id)
    if (prev === undefined) continue
    delta += e.btcSats - prev
  }
  for (const [id, sats] of before) {
    if (!to.byAsset.some((e) => e.id === id)) delta -= sats
  }
  return delta
}

export function accumulationMonths(snapshots: Snapshot[], now = new Date(), count = 6): AccumulationMonth[] {
  const records = satsRecords(snapshots)
  if (!records.length) return []
  const months: string[] = []
  for (let i = count - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1)
    months.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`)
  }
  return months.map((month, i) => {
    const inMonth = records.filter((r) => r.date.startsWith(month))
    const base = { month, partial: false, gap: false, current: i === months.length - 1 }
    if (!inMonth.length) return { ...base, sats: null }
    const before = records.filter((r) => r.date.slice(0, 7) < month).at(-1)
    const last = inMonth[inMonth.length - 1]
    const previous = new Date(now.getFullYear(), now.getMonth() - (count - 1 - i) - 1, 1)
    const previousMonth = `${previous.getFullYear()}-${String(previous.getMonth() + 1).padStart(2, '0')}`
    if (!before) {
      const delta = attributableDelta(inMonth[0], last)
      if (delta === undefined) return { ...base, sats: null, partial: true, unattributed: true }
      return { ...base, sats: delta, partial: true }
    }
    const gap = before.date.slice(0, 7) < previousMonth
    const delta = attributableDelta(before, last)
    if (delta === undefined) return { ...base, sats: null, gap, unattributed: true }
    return { ...base, sats: delta, gap }
  })
}

/**
 * O que mudou entre o registro mais antigo dos últimos 30 dias e o último,
 * com o intervalo de verdade. Menos de uma semana de registros não é ritmo.
 * Ritmo só dos ativos que continuam — sem composição nos dois lados, não
 * há ritmo para dizer, pela mesma razão do mês.
 */
export function recentPace(snapshots: Snapshot[]): { sats: number; days: number; from: string; to: string } | undefined {
  const records = satsRecords(snapshots)
  const last = records.at(-1)
  if (!last) return undefined
  const first = records.find((r) => at(last.date) - at(r.date) <= 30 * dayMs)
  if (!first || first === last) return undefined
  const days = Math.round((at(last.date) - at(first.date)) / dayMs)
  if (days < 7) return undefined
  const sats = attributableDelta(first, last)
  return sats === undefined ? undefined : { sats, days, from: first.date, to: last.date }
}
