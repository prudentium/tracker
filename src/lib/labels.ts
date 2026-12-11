import type { Asset, TxLabel } from './types'

/** Teto do campo, o mesmo da validação do cofre. */
export const MAX_TX_LABELS = 20_000

/**
 * Grava ou troca o rótulo manual de uma entrada on-chain, por txid.
 * Uma entrada por txid: a última escrita vence. Só on-chain usa; os
 * outros ativos passam intactos.
 */
export function setTxLabel(assets: Asset[], assetId: string, txid: string, label: TxLabel): Asset[] {
  return assets.map((a) => {
    if (a.id !== assetId || a.kind !== 'btc-onchain') return a
    const rest = (a.txLabels ?? []).filter((l) => l.txid !== txid)
    return { ...a, txLabels: [...rest, { txid, label }].slice(-MAX_TX_LABELS) }
  })
}

/**
 * Apaga o rótulo manual: a entrada volta ao automático. Sem entrada,
 * o campo some — não se guarda um valor "auto".
 */
export function removeTxLabel(assets: Asset[], assetId: string, txid: string): Asset[] {
  return assets.map((a) => {
    if (a.id !== assetId || a.kind !== 'btc-onchain') return a
    const rest = (a.txLabels ?? []).filter((l) => l.txid !== txid)
    return { ...a, txLabels: rest.length ? rest : undefined }
  })
}
