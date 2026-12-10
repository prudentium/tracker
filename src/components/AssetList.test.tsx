import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { AssetValuation } from '../lib/portfolio'
import AssetList from './AssetList'

// Ativo inventado: o teste é do layout da linha, não de saldo de ninguém.
const val: AssetValuation = {
  asset: { id: 'x', kind: 'btc-onchain', label: 'BTC on-chain', quantity: 0.01, avgPriceBrl: 1, updatedAt: new Date().toISOString() },
  valueBrl: 1000,
  valueUsd: 200,
  sats: 1_000_000,
  costUsd: 800,
  pnlUsd: 200.4,
  pnlPct: 0.2505,
  avgPriceUsd: 1,
  pnlEstimated: true,
  unpricedSats: 0,
  pendingSats: 0,
}

describe('AssetList', () => {
  it('nome inteiro na linha, L/P curto na segunda linha', () => {
    const html = renderToStaticMarkup(<AssetList vals={[val]} hasPrices hidden={false} onSelect={() => {}} />)
    expect(html).toContain('BTC on-chain')
    expect(html).toContain('col-span-2')
    expect(html).toContain('+25,1%')
    expect(html).not.toContain('200,40')
  })

  it('parcial sem estimativa não vira est.', () => {
    const html = renderToStaticMarkup(
      <AssetList vals={[{ ...val, pnlEstimated: false, unpricedSats: 500 }]} hasPrices hidden={false} onSelect={() => {}} />,
    )
    expect(html).toContain('parcial')
    expect(html).not.toContain('est.')
  })

  it('modo oculto continua sem valor, quantidade nem L/P', () => {
    const html = renderToStaticMarkup(<AssetList vals={[val]} hasPrices hidden onSelect={() => {}} />)
    expect(html).toContain('BTC on-chain')
    expect(html).not.toMatch(/1\.000|sats|%/)
  })
})
