/**
 * Compra de L-BTC registrada à mão: sats que entraram, DePix que saiu.
 * Nada aqui vai para a rede: o câmbio do dia vem da série já guardada no
 * aparelho, e o custo real sai do que foi de fato pago, não de uma
 * cotação de fora.
 */
import type { Asset, LbtcPurchase } from './types'

/** Teto de registros por ativo: folga para anos de compras, sem pesar o cofre. */
export const MAX_PURCHASES = 2000

/**
 * Custo real efetivo por BTC, em dólar: DePix pago convertido pelo câmbio
 * do dia da compra (R$ por US$). 1 DePix = R$ 1, então o dólar pago é
 * DePix ÷ câmbio, e o custo por BTC divide pelos sats que entraram.
 * Spread e taxas já estão dentro, porque é o que foi de fato pago.
 */
export function realCostUsdPerBtc(depixPaid: number, sats: number, fxBrlPerUsd: number): number | undefined {
  if (!Number.isFinite(depixPaid) || !Number.isFinite(sats) || !Number.isFinite(fxBrlPerUsd)) return undefined
  if (depixPaid <= 0 || sats <= 0 || fxBrlPerUsd <= 0) return undefined
  return depixPaid / fxBrlPerUsd / (sats / 1e8)
}

/** Monta o registro da compra. `real` só quando houve DePix pago. */
export function lbtcPurchase(date: string, sats: number, usdPerBtc: number, depix?: number): LbtcPurchase {
  const paid = depix !== undefined && depix > 0 ? depix : undefined
  return { date, sats, ...(paid !== undefined ? { depix: paid } : {}), usdPerBtc, real: paid !== undefined }
}

/**
 * Baixa o DePix gasto do primeiro ativo DePix, sem passar de zero. Sem
 * ativo DePix cadastrado, nada muda — o custo real ainda é calculado, só
 * o saldo não é baixado.
 */
export function debitDepix(assets: Asset[], spent: number): Asset[] {
  if (!(spent > 0)) return assets
  let done = false
  return assets.map((a) => {
    if (done || a.kind !== 'depix') return a
    done = true
    return { ...a, quantity: Math.max(0, a.quantity - spent) }
  })
}
