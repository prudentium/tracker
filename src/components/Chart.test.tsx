import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import Chart from './Chart'
import Goals from './Goals'

// Valores inventados, como nos outros testes de tela.
const points = [
  { date: '2026-12-01', recorded: 1000 },
  { date: '2026-12-02', recorded: null },
  { date: '2026-12-03', recorded: 1200 },
  { date: '2026-12-04', recorded: 1100 },
]

describe('gráfico e acúmulo na tela', () => {
  it('SVG próprio com slider acessível e sem ponte sobre o buraco', () => {
    const html = renderToStaticMarkup(<Chart points={points} assets={[]} hidden={false} />)
    expect(html).toContain('role="slider"')
    expect(html).toContain('3 registros · um por dia, sozinho')
    expect(html).not.toContain('Estimado')
    // Um trecho de linha só (dias 3-4); o dia 1 isolado é marcador.
    expect(html.match(/<path[^>]*stroke="var\(--color-primary\)"/g)).toHaveLength(1)
    expect(html).toContain('<circle')
  })

  it('sem registro, estado vazio curto sem gráfico inventado', () => {
    const html = renderToStaticMarkup(<Chart points={points.map((p) => ({ ...p, recorded: null }))} assets={[]} hidden={false} />)
    expect(html).toContain('Nenhum registro ainda')
    expect(html).not.toContain('<svg')
  })

  it('modo oculto não deixa valor nem forma no DOM', () => {
    const chart = renderToStaticMarkup(<Chart points={points} assets={[]} hidden />)
    expect(chart).toContain('Valores ocultos')
    expect(chart).not.toContain('<svg')
    const goals = renderToStaticMarkup(
      <Goals btcSats={123_456} goal={1_000_000} snapshots={[{ date: '2026-12-09', brl: 0, usd: 0, sats: 0, btcSats: 123_456 }]} hidden onGoal={() => {}} />,
    )
    expect(goals).not.toContain('123')
    expect(goals).not.toContain('<svg')
  })
})
