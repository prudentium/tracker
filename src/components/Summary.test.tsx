import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import Summary from './Summary'

// Totais inventados.
const total = { brl: 0, usd: 1000, sats: 100_000, cost: 800, pnl: 200, pnlPct: 0.25, partial: false, estimated: false }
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

  it('sem preço aparece discreto junto ao frescor, nunca como total zero', () => {
    expect(render(total, true)).toContain('sem preço')
    expect(render(total, false)).not.toContain('sem preço')
    expect(render(total, true, true)).not.toContain('sem preço')
  })
})
