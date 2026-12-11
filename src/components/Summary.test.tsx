import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import Summary from './Summary'

// Totais inventados.
const total = { brl: 0, usd: 1000, sats: 100_000 }
const render = (t: typeof total, unpriced = false, hidden = false) =>
  renderToStaticMarkup(<Summary total={t} unpriced={unpriced} hidden={hidden} />)

describe('Summary', () => {
  it('só total e lente: sem pílula de L/P, sem est. nem parcial', () => {
    const html = render(total)
    expect(html).toContain('Patrimônio')
    expect(html).toContain('US$')
    expect(html).not.toContain('est.')
    expect(html).not.toContain('parcial')
    expect(html).not.toContain('estimado')
    expect(html).not.toContain('+US$')
  })

  it('oculto: o total lê "saldos ocultos" para o leitor de tela', () => {
    const html = render(total, false, true)
    expect(html).toContain('saldos ocultos')
    expect(html).toContain('aria-hidden')
    expect(html).not.toContain('1.000')
  })

  it('sem preço, com saldo: o total é "Sem preço ainda", nunca US$ 0,00', () => {
    const html = render({ brl: 0, usd: 0, sats: 0 }, true)
    expect(html).toContain('Sem preço ainda')
    expect(html).not.toContain('US$\u00a00,00')
    expect(html).not.toContain('0 sats')
    // A ressalva miúda ao lado de "Patrimônio" saiu: o número grande já diz.
    expect(html).not.toContain('· sem preço')
  })

  it('zero de verdade, com preço: o total continua US$ 0,00', () => {
    const html = render({ brl: 0, usd: 0, sats: 0 })
    // O "US$" vai num span e o número noutro; o que prova o zero é o 0,00.
    expect(html).toContain('0,00')
    expect(html).not.toContain('Sem preço ainda')
  })

  it('oculto e sem preço: os pontos, não "Sem preço ainda"', () => {
    const html = render({ brl: 0, usd: 0, sats: 0 }, true, true)
    expect(html).toContain('saldos ocultos')
    expect(html).not.toContain('Sem preço ainda')
  })
})
