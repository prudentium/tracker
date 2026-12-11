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
})
