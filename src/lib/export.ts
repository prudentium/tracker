import { toLocalStamp } from './format'
import { KIND_INFO, totals, valueAsset, type AssetValuation } from './portfolio'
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
  const vals = data.assets.map((a) => valueAsset(a, data.prices))
  // Sem a origem dos ativos: xpub, descriptor e endereço não vão para um
  // arquivo em texto puro que pode acabar num e-mail ou planilha na nuvem.
  // Sem custo nem L/P: o CSV é patrimônio e movimentos, não ganho — a
  // quebra de formato é intencional. Sats é a quantidade em sats para o
  // que é BTC; para o resto, a célula fica vazia, nunca 0.
  // Cobertura: um CSV de carteira com histórico parcial tem de dizer isso.
  // On-chain com histórico conferido lê "completa" ou "parcial"; sem
  // nenhuma conferência, "sem dados"; o resto não tem histórico on-chain.
  const coverageCell = (v: AssetValuation): string => {
    if (v.asset.kind !== 'btc-onchain') return ''
    if (!v.coverage) return 'sem dados'
    return v.coverage.partial ? 'parcial' : 'completa'
  }
  const header = ['Ativo', 'Tipo', 'Quantidade', 'Unidade', 'Valor (USD)', 'Sats', 'Cobertura']
  // Sem preços, valor e sats não são zero: são vazios, nunca 0,00.
  const hasPrices = !!data.prices
  const rows = vals.map((v) => [
    v.asset.label,
    KIND_INFO[v.asset.kind].name,
    num(v.asset.quantity, 8),
    KIND_INFO[v.asset.kind].unit,
    hasPrices ? num(v.valueUsd) : '',
    KIND_INFO[v.asset.kind].btcBased && hasPrices ? Math.round(v.sats) : '',
    coverageCell(v),
  ])
  const t = totals(vals)
  const onchain = vals.filter((v) => v.asset.kind === 'btc-onchain')
  const withoutFull = onchain.filter((v) => !v.coverage || v.coverage.partial).length
  const totalCoverage =
    onchain.length === 0 ? '' : withoutFull === 0 ? 'cobertura completa' : `Sem cobertura total de ${withoutFull}`
  rows.push(['TOTAL', '', '', '', hasPrices ? num(t.usd) : '', hasPrices ? Math.round(t.sats) : '', totalCoverage])
  // O TOTAL é o guardado, então a soma das linhas não fecha sem dizer onde
  // foi o resto: a linha "Para gastar" mostra o Lightning à parte, e
  // TOTAL + Para gastar = soma das linhas.
  const lightningVal = vals.find((v) => v.asset.kind === 'lightning' && v.asset.quantity > 0)
  if (lightningVal) {
    rows.push([
      'Para gastar (Lightning)',
      'Lightning',
      num(lightningVal.asset.quantity, 8),
      'BTC',
      hasPrices ? num(lightningVal.valueUsd) : '',
      hasPrices ? Math.round(lightningVal.sats) : '',
      '',
    ])
  }

  const lines = [header, ...rows].map((r) => r.map(cell).join(';'))
  // Sem BRL: USD é a régua única desde o PR #26. Registros antigos guardam
  // BRL no cofre, mas o CSV não o exporta mais.
  lines.push('', 'Data;Patrimônio (USD);Sats')
  for (const s of data.snapshots) lines.push([s.date, num(s.usd), s.sats].join(';'))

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

/** Data e hora locais: dois arquivos no mesmo dia não têm o mesmo nome. */
export const stamp = () => toLocalStamp(new Date())
