import type { Snapshot } from './types'

/**
 * Acúmulo a partir dos registros diários, sem enfeitar o que falta.
 *
 * Mês sem registro é `null`, não zero. Mês cujo registro anterior é de
 * antes do mês passado carrega o buraco junto e diz isso (`gap`), em vez de
 * fingir que tudo aconteceu naquele mês. O primeiro mês só conta do
 * primeiro registro (`partial`). Ritmo é o que houve num intervalo dito em
 * dias — nunca previsão de quando a meta chega.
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
}

export interface SatsRecord {
  date: string
  sats: number
}

const dayMs = 864e5
const at = (date: string) => Date.parse(`${date}T12:00:00Z`)

/** Registros com sats de bitcoin, em ordem; registro antigo sem o campo fica fora. */
export function satsRecords(snapshots: Snapshot[]): SatsRecord[] {
  return snapshots
    .filter((s): s is Snapshot & { btcSats: number } => s.btcSats !== undefined)
    .map((s) => ({ date: s.date, sats: s.btcSats }))
    .sort((a, b) => a.date.localeCompare(b.date))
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
    if (!before) return { ...base, sats: last.sats - inMonth[0].sats, partial: true }
    const previous = new Date(now.getFullYear(), now.getMonth() - (count - 1 - i) - 1, 1)
    const previousMonth = `${previous.getFullYear()}-${String(previous.getMonth() + 1).padStart(2, '0')}`
    return { ...base, sats: last.sats - before.sats, gap: before.date.slice(0, 7) < previousMonth }
  })
}

/**
 * O que mudou entre o registro mais antigo dos últimos 30 dias e o último,
 * com o intervalo de verdade. Menos de uma semana de registros não é ritmo.
 */
export function recentPace(snapshots: Snapshot[]): { sats: number; days: number; from: string; to: string } | undefined {
  const records = satsRecords(snapshots)
  const last = records.at(-1)
  if (!last) return undefined
  const first = records.find((r) => at(last.date) - at(r.date) <= 30 * dayMs)
  if (!first || first === last) return undefined
  const days = Math.round((at(last.date) - at(first.date)) / dayMs)
  return days >= 7 ? { sats: last.sats - first.sats, days, from: first.date, to: last.date } : undefined
}
