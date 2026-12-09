import { toLocalDate } from './format'
import { KIND_INFO, totals, valueAsset } from './portfolio'
import type { VaultData } from './types'

/** Número com vírgula decimal, sem separador de milhar (compatível com Excel pt-BR). */
const num = (v: number, d = 2) => (Number.isFinite(v) ? v.toFixed(d).replace('.', ',') : '')

const cell = (v: string | number) => {
  let s = String(v)
  // Um nome começando com = + - @ (ou tab/CR) viraria fórmula na planilha.
  // Números formatados ("-123,45") continuam números.
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(,\d+)?$/.test(s)) s = `'${s}`
  return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export function buildCsv(data: VaultData): string {
  const vals = data.assets.map((a) => valueAsset(a, data.prices, data.history))
  // Sem a origem dos ativos: xpub, descriptor e endereço não vão para um
  // arquivo em texto puro que pode acabar num e-mail ou planilha na nuvem.
  const header = [
    'Ativo', 'Tipo', 'Quantidade', 'Unidade', 'Preço médio (BRL)',
    'Custo (BRL)', 'Valor (BRL)', 'Valor (USD)', 'Equivalente (sats)', 'L/P (BRL)', 'L/P (%)',
  ]
  const rows = vals.map((v) => [
    v.asset.label,
    KIND_INFO[v.asset.kind].name,
    num(v.asset.quantity, 8),
    KIND_INFO[v.asset.kind].unit,
    num(v.avgPriceBrl),
    num(v.costBrl),
    num(v.valueBrl),
    num(v.valueUsd),
    Math.round(v.sats),
    num(v.pnlBrl),
    num(v.pnlPct * 100),
  ])
  const t = totals(vals)
  rows.push(['TOTAL', '', '', '', '', num(t.cost), num(t.brl), num(t.usd), Math.round(t.sats), num(t.pnl), num(t.pnlPct * 100)])

  const lines = [header, ...rows].map((r) => r.map(cell).join(';'))
  lines.push('', 'Data;Patrimônio (BRL);Patrimônio (USD);Sats')
  for (const s of data.snapshots) lines.push([s.date, num(s.brl), num(s.usd), s.sats].join(';'))

  return `\uFEFF${lines.join('\r\n')}`
}

export function downloadFile(name: string, content: string, type: string) {
  const blob = new Blob([content], { type })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export const stamp = () => toLocalDate(new Date())
