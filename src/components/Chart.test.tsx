import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Asset, PriceHistory } from '../lib/types'
import Chart, { averageLabel, vsAverage } from './Chart'
import Goals from './Goals'

// Valores inventados, como nos outros testes de tela.
const history: PriceHistory = {
  fetchedAt: '2026-12-09T12:00:00.000Z',
  btcBrl: [],
  btcUsd: [
    ['2026-11-20', 100_000],
    ['2026-11-21', 102_000],
    ['2026-12-08', 110_000],
    ['2026-12-09', 108_000],
  ],
  usdcBrl: [],
}
const wallet: Asset = {
  id: '1', kind: 'btc-onchain', label: 'BTC', quantity: 0, avgPriceBrl: 0,
  txHistory: {
    source: 'x', counts: [],
    events: [
      {
        txid: 'a'.repeat(64), kind: 'receive', netSats: 10_000, inSats: 10_000, outSats: 0, feeSats: 0,
        confirmed: true, time: Math.floor(new Date(2026, 11, 8, 12).getTime() / 1000), refs: ['0/0'],
      },
      {
        txid: 'b'.repeat(64), kind: 'send', netSats: -2_000, inSats: 0, outSats: 2_000, feeSats: 0,
        confirmed: true, time: Math.floor(new Date(2026, 11, 8, 15).getTime() / 1000), refs: ['0/0'],
      },
    ],
  },
}

describe('gráfico e acúmulo na tela', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 11, 9, 18, 0, 0))
  })
  afterEach(() => vi.useRealTimers())

  it('um gráfico só: preço, variação do período e marcas de entrada e saída', () => {
    const html = renderToStaticMarkup(<Chart history={history} assets={[wallet]} hidden={false} />)
    expect(html).toContain('Bitcoin')
    expect(html).toContain('role="slider"')
    expect(html).toContain('em 1M')
    expect(html).toContain('Ponto claro, entrada · anel, saída')
    // Sem a alternância antiga nem o título repetido.
    expect(html).not.toContain('Geral')
    expect(html).not.toContain('Patrimônio')
    for (const label of ['1S', '1M', '3M', '1A']) expect(html).toContain(`>${label}</button>`)
    // Ponto claro da entrada e anel da saída, no mesmo dia.
    expect(html).toContain('fill="var(--color-foreground)"')
    expect(html).toContain('stroke="var(--color-muted)"')
  })

  it('médio tracejado com ressalvas; fora da faixa, seta na borda sem esticar o eixo', () => {
    const dentro = renderToStaticMarkup(
      <Chart history={history} assets={[wallet]} average={{ priceUsd: 105_000, estimated: true, partial: true }} hidden={false} />,
    )
    expect(dentro).toContain('stroke-dasharray="4 4"')
    expect(dentro).toContain('105.000 est. · parcial')
    // Bem abaixo da faixa do período: sem linha, sem eixo esticado, seta para baixo.
    const abaixo = renderToStaticMarkup(
      <Chart history={history} assets={[wallet]} average={{ priceUsd: 42_100, estimated: false, partial: false }} hidden={false} />,
    )
    expect(abaixo).not.toContain('stroke-dasharray')
    expect(abaixo).toContain('42.100 ↓')
    const acima = renderToStaticMarkup(
      <Chart history={history} assets={[wallet]} average={{ priceUsd: 200_000, estimated: false, partial: false }} hidden={false} />,
    )
    expect(acima).toContain('200.000 ↑')
    // Sem custo, nada inventado; legenda do ponto continua a mesma.
    const sem = renderToStaticMarkup(<Chart history={history} assets={[wallet]} hidden={false} />)
    expect(sem).not.toContain('médio')
    expect(sem).toContain('Ponto claro, entrada · anel, saída')
  })

  it('rótulo e diferença do médio, sinal e palavra sem repetir', () => {
    expect(averageLabel({ priceUsd: 42_100, estimated: false, partial: false })).toBe('médio US$\u00a042.100')
    expect(vsAverage(108_000, 100_000)).toBe('+8% sobre o médio')
    expect(vsAverage(95_000, 100_000)).toBe('5% abaixo do médio')
    expect(vsAverage(100_000, 100_000)).toBe('no médio')
  })

  it('pílula de período na linha do título e eixo em português curto', () => {
    const html = renderToStaticMarkup(<Chart history={history} assets={[wallet]} hidden={false} />)
    expect(html.indexOf('>1S</button>')).toBeLessThan(html.indexOf('role="slider"'))
    expect(html).toContain('20 nov')
    expect(html).toContain('9 dez')
    expect(html).not.toContain('20/11')
    // Sem gráfico, sem pílula.
    expect(renderToStaticMarkup(<Chart assets={[wallet]} hidden={false} />)).not.toContain('>1S</button>')
  })

  it('sem BTC on-chain o preço funciona; sem série, estado curto', () => {
    const html = renderToStaticMarkup(<Chart history={history} assets={[]} hidden={false} />)
    expect(html).toContain('<svg')
    expect(html).not.toContain('Ponto claro')
    const empty = renderToStaticMarkup(<Chart assets={[wallet]} hidden={false} />)
    expect(empty).toContain('Atualize para ver o preço')
    expect(empty).not.toContain('<svg')
  })

  it('modo oculto não deixa valor, marca nem forma no DOM', () => {
    const chart = renderToStaticMarkup(
      <Chart history={history} assets={[wallet]} average={{ priceUsd: 105_000, estimated: true, partial: false }} hidden />,
    )
    expect(chart).toContain('Valores ocultos')
    expect(chart).not.toContain('<svg')
    expect(chart).not.toContain('108')
    expect(chart).not.toContain('105')
    expect(chart).not.toContain('médio')
    expect(chart).not.toContain('>1S</button>')
    expect(chart).not.toContain('sats')
    const goals = renderToStaticMarkup(
      <Goals btcSats={123_456} goal={1_000_000} snapshots={[{ date: '2026-12-09', brl: 0, usd: 0, sats: 0, btcSats: 123_456 }]} hidden onGoal={() => {}} />,
    )
    expect(goals).not.toContain('123')
    expect(goals).not.toContain('<svg')
  })
})
