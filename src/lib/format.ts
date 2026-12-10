const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })
const usd = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'USD' })
const int = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 })
const pct = new Intl.NumberFormat('pt-BR', { style: 'percent', maximumFractionDigits: 2, signDisplay: 'exceptZero' })
const usdWhole = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })
const pctShort = new Intl.NumberFormat('pt-BR', { style: 'percent', maximumFractionDigits: 1, signDisplay: 'exceptZero' })
const qtyFormatters = new Map<number, Intl.NumberFormat>()

export const HIDDEN = '••••••'

export const fmtBrl = (v: number) => brl.format(v)
export const fmtUsd = (v: number) => usd.format(v)
/** Preço do BTC: centavo num número de cinco dígitos é só ruído. */
export const fmtUsdWhole = (v: number) => usdWhole.format(v)
export const fmtSats = (v: number) => `${int.format(Math.round(v))} sats`
export const fmtPct = (v: number) => (Number.isFinite(v) ? pct.format(v) : '—')
export const fmtQty = (v: number, max = 8) => {
  let f = qtyFormatters.get(max)
  if (!f) {
    f = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: max })
    qtyFormatters.set(max, f)
  }
  return f.format(v)
}

export const signedUsd = (v: number) => (v > 0 ? '+' : '') + usd.format(v)

/** L/P de linha de lista, percentual com uma casa. Abaixo de US$ 100 vão
 * os centavos: dólar inteiro fazia ganho pequeno ler como zero ao lado de
 * uma porcentagem, e as linhas não fechavam com o total do topo. Daí para
 * cima centavo é ruído e só rouba largura da quantidade. */
export const signedUsdShort = (v: number) =>
  (v > 0 ? '+' : '') + (Math.abs(v) < 100 ? usd.format(v) : usdWhole.format(v))
export const fmtPctShort = (v: number) => (Number.isFinite(v) ? pctShort.format(v) : '—')

/** Data local no formato YYYY-MM-DD. */
export function toLocalDate(d: Date) {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/**
 * Converte texto digitado em pt-BR ("1.234,56") ou en ("1,234.56") para número.
 * Com os dois separadores, o último é o decimal. Um separador só é decimal,
 * para "0.001" continuar sendo 0,001 BTC; pontos repetidos são milhar.
 */
export function parseNumber(input: string): number {
  const s = input.trim().replace(/\s/g, '')
  if (!/^[+-]?\d[\d.,]*$/.test(s)) return NaN
  const lastDot = s.lastIndexOf('.')
  const lastComma = s.lastIndexOf(',')
  if (lastDot >= 0 && lastComma >= 0) {
    const decimal = lastDot > lastComma ? '.' : ','
    const thousands = decimal === '.' ? ',' : '.'
    const normalized = s.split(thousands).join('')
    if (normalized.indexOf(decimal) !== normalized.lastIndexOf(decimal)) return NaN
    return Number(normalized.replace(decimal, '.'))
  }
  if (lastComma >= 0) {
    if (s.indexOf(',') !== lastComma) return NaN
    return Number(s.replace(',', '.'))
  }
  if (lastDot >= 0 && s.indexOf('.') !== lastDot) {
    // "1.234.567": só aceita grupos de milhar bem formados.
    return /^[+-]?\d{1,3}(\.\d{3})+$/.test(s) ? Number(s.replace(/\./g, '')) : NaN
  }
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
