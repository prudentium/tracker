import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { AssetValuation } from '../lib/portfolio'
import AssetList from './AssetList'

// Ativo inventado: o teste é do layout da linha, não de saldo de ninguém.
const val: AssetValuation = {
  asset: { id: 'x', kind: 'btc-onchain', label: 'BTC on-chain', quantity: 0.01, updatedAt: new Date().toISOString() },
  valueUsd: 200,
  sats: 1_000_000,
  pendingSats: 0,
}

describe('AssetList', () => {
  it('nome inteiro na linha, quantidade e valor, sem L/P', () => {
    const html = renderToStaticMarkup(<AssetList vals={[val]} hasPrices hidden={false} onSelect={() => {}} />)
    expect(html).toContain('BTC on-chain')
    expect(html).toContain('col-span-2')
    expect(html).toContain('1.000.000 sats')
    expect(html).toContain('US$\u00a0200,00')
    expect(html).not.toContain('%')
    expect(html).not.toContain('est.')
    expect(html).not.toContain('parcial')
  })

  it('sem preços, ativo com saldo diz "sem preço", nunca US$ 0,00', () => {
    const html = renderToStaticMarkup(<AssetList vals={[val]} hasPrices={false} hidden={false} onSelect={() => {}} />)
    expect(html).toContain('sem preço')
    expect(html).not.toContain('US$\u00a00,00')
    // Quantidade zero é zero de verdade, não falta de preço.
    const zero = renderToStaticMarkup(
      <AssetList vals={[{ ...val, asset: { ...val.asset, quantity: 0 }, valueUsd: 0 }]} hasPrices={false} hidden={false} onSelect={() => {}} />,
    )
    expect(zero).toContain('US$\u00a00,00')
    expect(zero).not.toContain('sem preço')
  })

  it('modo oculto continua sem valor nem quantidade', () => {
    const html = renderToStaticMarkup(<AssetList vals={[val]} hasPrices hidden onSelect={() => {}} />)
    expect(html).toContain('BTC on-chain')
    expect(html).not.toMatch(/1\.000|sats|%/)
  })

  it('valor positivo abaixo de US$ 0,005 lê "—", nunca "US$ 0,00"', () => {
    const html = renderToStaticMarkup(
      <AssetList vals={[{ ...val, valueUsd: 0.004 }]} hasPrices hidden={false} onSelect={() => {}} />,
    )
    expect(html).toContain('—')
    expect(html).not.toContain('US$\u00a00,00')
    // Zero de verdade continua zero.
    const zero = renderToStaticMarkup(
      <AssetList vals={[{ ...val, valueUsd: 0 }]} hasPrices hidden={false} onSelect={() => {}} />,
    )
    expect(zero).toContain('US$\u00a00,00')
    expect(zero).not.toContain('—')
  })

  it('a linha marca o alvo do retorno de foco', () => {
    const html = renderToStaticMarkup(<AssetList vals={[val]} hasPrices hidden={false} onSelect={() => {}} />)
    expect(html).toContain('data-focus-return="asset-x"')
  })

  it('sem ativos, o vazio aponta para o +', () => {
    const html = renderToStaticMarkup(<AssetList vals={[]} hasPrices hidden={false} onSelect={() => {}} />)
    expect(html).toContain('Nenhum ativo ainda.')
    expect(html).toContain('Toque no + acima para adicionar o primeiro.')
  })
})
