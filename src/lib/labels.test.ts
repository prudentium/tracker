import { describe, expect, it } from 'vitest'
import { removeTxLabel, setTxLabel } from './labels'
import type { Asset } from './types'

// Valores inventados.
const txid = 'a'.repeat(64)
const other = 'b'.repeat(64)
const onchain = (extra: Partial<Asset> = {}): Asset => ({
  id: 'w',
  kind: 'btc-onchain',
  label: 'BTC',
  quantity: 0,
  avgPriceBrl: 0,
  ...extra,
})
const lbtc = (): Asset => ({ id: 'l', kind: 'lbtc', label: 'L-BTC', quantity: 0, avgPriceBrl: 0 })

describe('rótulo manual por txid', () => {
  it('grava, troca e apaga; resto do cofre intacto', () => {
    const assets = [onchain(), lbtc()]
    const labelled = setTxLabel(assets, 'w', txid, 'buy')
    expect(labelled[0].txLabels).toEqual([{ txid, label: 'buy' }])
    expect(labelled[1]).toBe(assets[1])
    const changed = setTxLabel(labelled, 'w', txid, 'own')
    expect(changed[0].txLabels).toEqual([{ txid, label: 'own' }])
    const second = setTxLabel(changed, 'w', other, 'received')
    expect(second[0].txLabels).toEqual([
      { txid, label: 'own' },
      { txid: other, label: 'received' },
    ])
    const cleared = removeTxLabel(second, 'w', txid)
    expect(cleared[0].txLabels).toEqual([{ txid: other, label: 'received' }])
    const empty = removeTxLabel(cleared, 'w', other)
    expect(empty[0].txLabels).toBeUndefined()
  })

  it('ativo inexistente ou não on-chain não muda nada', () => {
    const assets = [onchain(), lbtc()]
    expect(setTxLabel(assets, 'falta', txid, 'buy')).toEqual(assets)
    expect(setTxLabel(assets, 'l', txid, 'buy')).toEqual(assets)
    expect(removeTxLabel(assets, 'l', txid)).toEqual(assets)
  })
})
