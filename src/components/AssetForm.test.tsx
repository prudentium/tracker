import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { Asset } from '../lib/types'
import AssetForm from './AssetForm'

// Ativos inventados: o teste é do formulário, não de saldo de ninguém.
const form = (a: Asset) =>
  renderToStaticMarkup(<AssetForm initial={a} assets={[a]} onSave={() => {}} onDelete={() => {}} onClose={() => {}} />)
const asset = (extra: Partial<Asset>): Asset => ({ id: 'x', kind: 'lbtc', label: 'Teste', quantity: 1, avgPriceBrl: 0, ...extra })

describe('AssetForm', () => {
  it('manual BTC: nome e quantidade na mesma fileira, dia que preenche o preço embaixo', () => {
    const html = form(asset({ kind: 'lightning' }))
    expect(html).toContain('grid-cols-[1.15fr_1fr]')
    expect(html).toContain('Qtd. (BTC)')
    expect(html).toContain('min-w-0')
    expect(html).toContain('Dia da compra (opcional)')
    expect(html).toContain('type="date"')
    expect(html).toContain('Escolher o dia')
    expect(html).toContain('Preço médio pago')
  })

  it('L-BTC: sem aumento, o campo de DePix pago não aparece', () => {
    // O campo vive no painel unificado, que só abre com entrada de sats.
    const html = form(asset({ avgPriceUsd: 90_000 }))
    expect(html).toContain('Preço médio pago')
    expect(html).not.toContain('DePix pago')
  })

  it('L-BTC em edição: o dia que preenchia o preço e sumia não existe mais', () => {
    // No L-BTC a data vive no painel unificado, onde é guardada; o campo
    // solto que só preenchia o preço saiu da tela.
    const html = form(asset({ avgPriceUsd: 90_000 }))
    expect(html).not.toContain('Dia da compra (opcional)')
    expect(html).not.toContain('type="date"')
    expect(html).toContain('Preço médio pago')
  })

  it('caixa manual tem a fileira, mas continua sem custo nem data', () => {
    const html = form(asset({ kind: 'depix' }))
    expect(html).toContain('grid-cols-[1.15fr_1fr]')
    expect(html).not.toContain('type="date"')
    expect(html).not.toContain('Preço médio pago')
  })

  it('automático: nome e origem inteiros, sem quantidade nem dia', () => {
    const html = form(asset({ kind: 'btc-onchain', source: 'bc1qexemplo' }))
    expect(html).not.toContain('grid-cols-[1.15fr_1fr]')
    expect(html).not.toContain('Qtd.')
    // O histórico automático já sabe os dias; um dia só seria pior.
    expect(html).not.toContain('type="date"')
    expect(html).toContain('Preço médio pago')
  })
})
