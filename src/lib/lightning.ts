/**
 * Lightning é dinheiro para gastar: o app registra só a entrada (a
 * recarga, com data quando conhecida) e deixa o gasto acontecer sem
 * anotação. O saldo continua manual — recarga soma, ajuste corrige o
 * número sem data e sem registro. Nada aqui marca gráfico, entra no
 * Acúmulo, nas metas ou no médio aprox.: a recarga é só um registro
 * com data, para responder "de onde veio o dinheiro de gasto?".
 */
import { fmtAxisDay, fmtSats } from './format'
import type { Asset, LightningTopUp } from './types'

/** Teto de recargas por ativo: folga para anos, sem pesar o cofre. */
export const MAX_TOPUPS = 2000

/** Motivo curto: um nome, não um contentor. */
export const MAX_TOPUP_REASON = 40

/**
 * Monta o registro da recarga: sats, dia escolhido (ou ausente, nunca
 * hoje inventado) e motivo curto opcional, aparado.
 */
export function lightningTopUp(sats: number, date?: string, reason?: string): LightningTopUp {
  const clean = reason?.trim().slice(0, MAX_TOPUP_REASON)
  return { ...(date ? { date } : {}), sats, ...(clean ? { reason: clean } : {}) }
}

/**
 * Recarregar: o saldo sobe sozinho e o registro entra na lista. Devolve
 * o erro quando recusa; nada muda nesse caso.
 */
export function addLightningTopUp(
  asset: Asset,
  sats: number,
  date?: string,
  reason?: string,
): { asset: Asset } | { error: string } {
  if (asset.kind !== 'lightning') return { error: 'Ativo não é Lightning' }
  if (!Number.isInteger(sats) || sats <= 0) return { error: 'Sats da recarga inválidos' }
  const topUps = [...(asset.topUps ?? []), lightningTopUp(sats, date, reason)].slice(-MAX_TOPUPS)
  return { asset: { ...asset, quantity: (Math.round(asset.quantity * 1e8) + sats) / 1e8, topUps } }
}

/**
 * Ajustar saldo: só o número novo, sem data, sem motivo, sem registro.
 * É assim que o gasto do dia a dia aparece — como saldo menor, nunca
 * como lista de gastos.
 */
export function adjustLightningBalance(asset: Asset, sats: number): { asset: Asset } | { error: string } {
  if (asset.kind !== 'lightning') return { error: 'Ativo não é Lightning' }
  if (!Number.isInteger(sats) || sats < 0) return { error: 'Saldo inválido' }
  return { asset: { ...asset, quantity: sats / 1e8 } }
}

/** Confirmação transitória da recarga: sats e dia, ou sem data. */
export function formatTopUpNotice(sats: number, date: string | undefined): string {
  const datePart = date ? ` · ${fmtAxisDay(new Date(`${date}T12:00:00`).getTime())}` : ' · sem data'
  return `Registrado: +${fmtSats(sats)}${datePart}`
}
