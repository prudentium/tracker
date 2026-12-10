/**
 * Compra de L-BTC registrada à mão: sats que entraram, DePix que saiu.
 * Nada aqui vai para a rede: o câmbio do dia vem da série já guardada no
 * aparelho, e o custo real sai do que foi de fato pago, não de uma
 * cotação de fora. A transferência ligada segue o mesmo espírito: marcar
 * uma entrada on-chain como vinda do Liquid é dizer de onde ela veio, e
 * o custo é carregado do que já foi registrado — nunca adivinhado.
 */
import { toLocalDate } from './format'
import { isInflow } from './pl'
import type { Asset, LbtcPurchase, LiquidLink } from './types'

/** Teto de registros por ativo: folga para anos de compras, sem pesar o cofre. */
export const MAX_PURCHASES = 2000

/** Teto de transferências ligadas por ativo on-chain. */
export const MAX_LIQUID_LINKS = 2000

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

/** Sats de um saldo guardado em BTC, sem poeira de ponto flutuante. */
const toSats = (btc: number) => Math.round(btc * 1e8)

/** Saldo em BTC depois de tirar sats, sem passar de zero. */
const minusSats = (btc: number, sats: number) => Math.max(0, toSats(btc) - sats) / 1e8

/**
 * Custo médio ponderado só das compras registradas, por BTC em dólar.
 * Sem compra registrada, nada: o médio informado à mão é outro caminho.
 */
export function lbtcWeightedAvgCost(purchases: LbtcPurchase[]): number | undefined {
  const sats = purchases.reduce((s, p) => s + p.sats, 0)
  if (sats <= 0) return undefined
  const cost = purchases.reduce((s, p) => s + (p.sats / 1e8) * p.usdPerBtc, 0)
  return cost / (sats / 1e8)
}

/**
 * Custo a carregar para uma entrada on-chain vinda do Liquid: a média do
 * saldo L-BTC, que já inclui as compras registradas (e, sem médio
 * informado, a média só das compras). Sem nenhum dos dois, não há custo
 * para carregar — e a marcação não acontece, em vez de inventar preço.
 */
export function carriedCostUsdPerBtc(lbtc: Asset): number | undefined {
  if ((lbtc.avgPriceUsd ?? 0) > 0) return lbtc.avgPriceUsd
  return lbtcWeightedAvgCost(lbtc.purchases ?? [])
}

/**
 * Sugestão, nunca automática: entrada com valor parecido com o saldo
 * L-BTC — até 5% abaixo, que é a folga da taxa de saída do Liquid. A
 * entrada tem de caber no saldo; transferência parcial não é sugerida,
 * mas pode ser marcada à mão.
 */
export function looksLikeLiquidTransfer(entrySats: number, lbtcSats: number): boolean {
  if (entrySats <= 0 || lbtcSats <= 0) return false
  return entrySats <= lbtcSats && entrySats >= lbtcSats * 0.95
}

export type LinkLiquidResult = { assets: Asset[] } | { error: string }

/**
 * Marca uma entrada on-chain como vinda do Liquid: baixa o L-BTC pelo
 * que saiu de lá, carrega o custo médio para a entrada, e a diferença
 * entre o que saiu e o que chegou fica registrada como taxa. Sem conta
 * dupla: depois de marcada, o L-BTC já baixou e só o on-chain conta.
 * Antes de marcar, o app não sabe que é transferência — a sugestão na
 * folha de L/P é o que chama para marcar, nunca uma baixa silenciosa.
 *
 * Se o que saiu for maior que o saldo L-BTC, recusa: partir a entrada
 * em "parte do Liquid, parte compra" seria adivinhar a origem do resto.
 */
export function linkLiquidTransfer(assets: Asset[], onchainId: string, txid: string, sentSats: number): LinkLiquidResult {
  const onchain = assets.find((a) => a.id === onchainId && a.kind === 'btc-onchain')
  if (!onchain) return { error: 'Ativo on-chain não encontrado' }
  const event = (onchain.txHistory?.events ?? []).find((e) => e.txid === txid)
  if (!event) return { error: 'Entrada não encontrada' }
  if (!event.confirmed || !isInflow(event)) return { error: 'Entrada não encontrada' }
  if ((onchain.liquidLinks ?? []).some((l) => l.txid === txid)) return { error: 'Entrada já marcada como vinda do Liquid' }
  if (!Number.isInteger(sentSats) || sentSats <= 0) return { error: 'Sats que saíram inválidos' }
  if (sentSats < event.netSats) return { error: 'Saiu menos do que chegou — confira os sats que saíram do Liquid' }
  const lbtc = assets.find((a) => a.kind === 'lbtc' && toSats(a.quantity) >= sentSats)
  if (!lbtc) return { error: 'Sats que saíram maiores que o saldo L-BTC' }
  const cost = carriedCostUsdPerBtc(lbtc)
  if (cost === undefined) return { error: 'O L-BTC não tem custo conhecido para carregar — registre compras ou informe o médio' }
  const link: LiquidLink = {
    txid,
    lbtcId: lbtc.id,
    sats: sentSats,
    feeSats: sentSats - event.netSats,
    usdPerBtc: cost,
    date: event.time !== undefined ? toLocalDate(new Date(event.time * 1000)) : toLocalDate(new Date()),
  }
  return {
    assets: assets.map((a) => {
      if (a.id === lbtc.id) return { ...a, quantity: minusSats(a.quantity, sentSats) }
      if (a.id === onchain.id) return { ...a, liquidLinks: [...(a.liquidLinks ?? []), link].slice(-MAX_LIQUID_LINKS) }
      return a
    }),
  }
}

/**
 * Desfaz a marcação: o L-BTC volta pelo que tinha saído e a entrada volta
 * ao preço de mercado na entrada (ou à correção manual, se houver). O
 * registro de compra não é tocado — ele continua lá, como estava.
 */
export function unlinkLiquidTransfer(assets: Asset[], onchainId: string, txid: string): Asset[] {
  const onchain = assets.find((a) => a.id === onchainId && a.kind === 'btc-onchain')
  const link = onchain?.liquidLinks?.find((l) => l.txid === txid)
  if (!onchain || !link) return assets
  // Devolve ao mesmo L-BTC de onde saiu; sem ele, ao primeiro que houver.
  const targetId = assets.some((x) => x.id === link.lbtcId && x.kind === 'lbtc')
    ? link.lbtcId
    : assets.find((x) => x.kind === 'lbtc')?.id
  return assets.map((a) => {
    if (a.id === onchain.id) {
      const rest = (a.liquidLinks ?? []).filter((l) => l.txid !== txid)
      return { ...a, liquidLinks: rest.length ? rest : undefined }
    }
    if (a.id === targetId) return { ...a, quantity: (toSats(a.quantity) + link.sats) / 1e8 }
    return a
  })
}
