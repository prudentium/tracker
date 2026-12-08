const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })
const usd = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'USD' })
const int = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 })
const pct = new Intl.NumberFormat('pt-BR', { style: 'percent', maximumFractionDigits: 2, signDisplay: 'exceptZero' })

export const HIDDEN = '••••••'

export const fmtBrl = (v: number) => brl.format(v)
export const fmtUsd = (v: number) => usd.format(v)
export const fmtSats = (v: number) => `${int.format(Math.round(v))} sats`
export const fmtPct = (v: number) => (Number.isFinite(v) ? pct.format(v) : '—')
export const fmtQty = (v: number, max = 8) =>
  new Intl.NumberFormat('pt-BR', { maximumFractionDigits: max }).format(v)

export const signedBrl = (v: number) => (v > 0 ? '+' : '') + brl.format(v)

/** Data local no formato YYYY-MM-DD. */
export function toLocalDate(d: Date) {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/** Converte texto digitado em pt-BR ("1.234,56") ou en ("1234.56") para número. */
export function parseNumber(input: string): number {
  const s = input.trim().replace(/\s/g, '')
  if (!s) return NaN
  if (s.includes(',')) return Number(s.replace(/\./g, '').replace(',', '.'))
  return Number(s)
}

export const relativeTime = (iso?: string) => {
  if (!iso) return 'nunca'
  const diff = (Date.now() - new Date(iso).getTime()) / 1000
  if (diff < 60) return 'agora'
  if (diff < 3600) return `há ${Math.floor(diff / 60)} min`
  if (diff < 86400) return `há ${Math.floor(diff / 3600)} h`
  return new Date(iso).toLocaleDateString('pt-BR')
}
