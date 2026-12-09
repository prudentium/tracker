import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import Summary from './Summary'

// Totais inventados.
const total = { brl: 0, usd: 1000, sats: 0, cost: 800, pnl: 200, pnlPct: 0.25, partial: false, estimated: false }
const render = (t: typeof total) =>
  renderToStaticMarkup(<Summary total={t} equivalentSats={100_000} hidden={false} />)

describe('Summary', () => {
  it('est. e parcial são ressalvas separadas', () => {
    expect(render({ ...total, partial: true })).toContain('parcial')
    expect(render({ ...total, partial: true })).not.toContain('est.')
    expect(render({ ...total, estimated: true })).toContain('est.')
    expect(render({ ...total, estimated: true, partial: true })).toContain('est. · parcial')
  })
})
