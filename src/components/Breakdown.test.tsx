import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { AssetValuation } from '../lib/portfolio'
import Breakdown from './Breakdown'

// Valores inventados: o teste é da alocação sem preço, não de saldo de ninguém.
const btc: AssetValuation = {
  asset: { id: 'b', kind: 'btc-onchain', label: 'BTC on-chain', quantity: 0.01, updatedAt: new Date().toISOString() },
  valueBrl: 1000,
  valueUsd: 200,
  sats: 1_000_000,
  pendingSats: 0,
}
const fiat: AssetValuation = {
  asset: { id: 'f', kind: 'usdc-base', label: 'USDC (Base)', quantity: 50, updatedAt: new Date().toISOString() },
  valueBrl: 250,
  valueUsd: 50,
  sats: 0,
  pendingSats: 0,
}
const render = (vals: AssetValuation[], hasPrices = true, hidden = false) =>
  renderToStaticMarkup(<Breakdown vals={vals} hasPrices={hasPrices} hidden={hidden} />)

describe('Breakdown', () => {
  it('com preço: sats, dólar do BTC e dólar do fiat', () => {
    const html = render([btc, fiat])
    expect(html).toContain('1.000.000 sats')
    expect(html).toContain('US$\u00a0200,00')
    expect(html).toContain('US$\u00a050,00')
    expect(html).toContain('width:')
  })

  it('sem preço, com saldo: o dólar é "sem preço", nunca US$ 0,00', () => {
    // Sem preços, o valor em dólar é zero nas avaliações — é o caso real:
    // os sats vêm da quantidade e continuam valendo.
    const html = render(
      [
        { ...btc, valueBrl: 0, valueUsd: 0 },
        { ...fiat, valueBrl: 0, valueUsd: 0 },
      ],
      false,
    )
    expect(html).toContain('sem preço')
    expect(html).not.toContain('US$\u00a00,00')
    // Sats não precisam de preço: a quantidade continua valendo.
    expect(html).toContain('1.000.000 sats')
    // Sem proporção para mostrar, a barra não desenha segmento nenhum.
    expect(html).not.toContain('width:')
  })

  it('quantidade zero é zero de verdade, não falta de preço', () => {
    const zero = render(
      [
        { ...btc, asset: { ...btc.asset, quantity: 0 }, valueUsd: 0, sats: 0 },
        { ...fiat, asset: { ...fiat.asset, quantity: 0 }, valueUsd: 0 },
      ],
      false,
    )
    expect(zero).toContain('US$\u00a00,00')
    expect(zero).not.toContain('sem preço')
  })

  it('modo oculto continua sem valor nem quantidade', () => {
    const html = render([btc, fiat], true, true)
    expect(html).toContain('••••••')
    expect(html).not.toContain('1.000.000')
    expect(html).not.toContain('200,00')
  })

  it('oculto e sem preço: os pontos, não "sem preço"', () => {
    const html = render([btc, fiat], false, true)
    expect(html).toContain('••••••')
    expect(html).not.toContain('sem preço')
  })

  it('sem ativos, não renderiza nada', () => {
    expect(render([])).toBe('')
  })
})
