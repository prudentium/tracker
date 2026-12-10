import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Asset, PriceHistory } from '../lib/types'
import Chart from './Chart'
import Goals from './Goals'
import ScrubChart from './ScrubChart'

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
    // Sem a legenda antiga: os marcadores ficam, o texto explicando sai.
    expect(html).not.toContain('Ponto claro')
    // Sem a alternância antiga nem o título repetido.
    expect(html).not.toContain('Geral')
    expect(html).not.toContain('Patrimônio')
    for (const label of ['1S', '1M', '3M', '1A']) expect(html).toContain(`>${label}</button>`)
    // Ponto claro da entrada (r 5) e anel branco da saída (r 7, traço 2,5),
    // no mesmo dia. Nada de anel cinza: a saída lê-se pela forma, não pela cor.
    expect(html).toContain('fill="var(--color-foreground)"')
    expect(html).toContain('r="5"')
    expect(html).toContain('r="7"')
    expect(html).toContain('stroke-width="2.5"')
    expect(html).not.toContain('stroke="var(--color-muted)"')
  })

  it('saída sozinha: mesmo raio da entrada, traço 2, interior com o fundo', () => {
    // Só a saída de 08/12, sem entrada no mesmo dia: o anel encolhe de r 7
    // para r 5 e o interior leva o fundo, para a linha não cruzar o buraco
    // e ele não ler como um "C" solto. O alvo do mesmo dia (teste acima)
    // continua com anel r 7 e traço 2,5 em volta do ponto.
    const soSaida: Asset = {
      id: '2', kind: 'btc-onchain', label: 'BTC', quantity: 0, avgPriceBrl: 0,
      txHistory: {
        source: 'x', counts: [],
        events: [
          {
            txid: 'b'.repeat(64), kind: 'send', netSats: -2_000, inSats: 0, outSats: 2_000, feeSats: 0,
            confirmed: true, time: Math.floor(new Date(2026, 11, 8, 15).getTime() / 1000), refs: ['0/0'],
          },
        ],
      },
    }
    const html = renderToStaticMarkup(<Chart history={history} assets={[soSaida]} hidden={false} />)
    expect(html).toContain('r="5"')
    expect(html).toContain('stroke-width="2"')
    expect(html).toContain('fill="var(--color-background)"')
    expect(html).not.toContain('r="7"')
    expect(html).not.toContain('stroke-width="2.5"')
    expect(html).not.toContain('stroke="var(--color-muted)"')
  })

  it('sem médio, gráfico nu, sem tracejada nem rótulo', () => {
    const html = renderToStaticMarkup(<Chart history={history} assets={[wallet]} hidden={false} />)
    expect(html).not.toContain('médio')
    expect(html).not.toContain('stroke-dasharray')
    expect(html).not.toContain('sobre o médio')
    expect(html).not.toContain('est.')
    // A linha de preço e as marcas continuam, sem a legenda.
    expect(html).not.toContain('Ponto claro')
    expect(html).toContain('fill="var(--color-foreground)"')
  })

  it('médio aprox. volta como referência: tracejada, rótulo e sats sem custo ditos', () => {
    // 100 mil está dentro da faixa (mínimo 100 mil, folga de 800): linha desenhada.
    const html = renderToStaticMarkup(
      <Chart history={history} assets={[wallet]} average={{ priceUsd: 100_000, unknownSats: 0, knownSats: 10_000 }} hidden={false} />,
    )
    expect(html).toContain('médio aprox. US$\u00a0100.000')
    expect(html).toContain('stroke-dasharray')
    expect(html).not.toContain('sobre o médio')
    expect(html).not.toContain('est.')
    expect(html).not.toContain('↓')
    // 90 mil está fora da faixa: só o rótulo na borda com seta, sem esticar o eixo.
    const fora = renderToStaticMarkup(
      <Chart history={history} assets={[wallet]} average={{ priceUsd: 90_000, unknownSats: 0, knownSats: 10_000 }} hidden={false} />,
    )
    expect(fora).toContain('médio aprox. US$\u00a090.000 ↓')
    // Sats sem custo conhecido são ditos junto ao rótulo.
    const comSemCusto = renderToStaticMarkup(
      <Chart history={history} assets={[wallet]} average={{ priceUsd: 100_000, unknownSats: 12_000, knownSats: 10_000 }} hidden={false} />,
    )
    expect(comSemCusto).toContain('médio aprox. US$\u00a0100.000 · 12.000 sats sem custo')
  })

  it('compra manual com data marca o dia com o mesmo ponto; sem data não marca', () => {
    const lbtc: Asset = {
      id: 'l', kind: 'lbtc', label: 'L-BTC', quantity: 0.02, avgPriceBrl: 0,
      purchases: [{ date: '2026-12-08', sats: 12_000, usdPerBtc: 100_000, real: false }],
    }
    const comData = renderToStaticMarkup(<Chart history={history} assets={[lbtc]} hidden={false} />)
    expect(comData).toContain('fill="var(--color-foreground)"')
    expect(comData).not.toContain('Ponto claro')
    const semData: Asset = {
      ...lbtc,
      purchases: [{ sats: 12_000, usdPerBtc: 100_000, real: false }],
    }
    const sem = renderToStaticMarkup(<Chart history={history} assets={[semData]} hidden={false} />)
    expect(sem).not.toContain('fill="var(--color-foreground)"')
    expect(sem).not.toContain('Ponto claro')
  })

  it('dia escolhido: o marcador cresce para não sumir atrás do dedo', () => {
    const html = renderToStaticMarkup(
      <ScrubChart
        xs={[0, 1, 2]}
        series={[{ values: [100, 101, 102], color: 'var(--color-primary)' }]}
        markers={[
          { index: 0, value: 100, r: 5, fill: 'var(--color-foreground)', stroke: 'var(--color-background)' },
          { index: 1, value: 101, r: 7, fill: 'none', stroke: 'var(--color-foreground)', strokeWidth: 2.5 },
        ]}
        yDomain={[99, 103]}
        formatTick={() => ''}
        selected={1}
        onSelect={() => {}}
        label="Preço de teste"
        valueText="dia 2"
      />,
    )
    // O anel do dia escolhido cresce de 7 para 9 (traço 2,5 para 3,5);
    // o ponto do outro dia fica em 5.
    expect(html).toContain('r="9"')
    expect(html).toContain('stroke-width="3.5"')
    expect(html).toContain('r="5"')
  })

  it('dia escolhido: saída sozinha cresce do mesmo jeito, do r 5 para o r 7', () => {
    const html = renderToStaticMarkup(
      <ScrubChart
        xs={[0, 1, 2]}
        series={[{ values: [100, 101, 102], color: 'var(--color-primary)' }]}
        markers={[
          { index: 0, value: 100, r: 5, fill: 'var(--color-foreground)', stroke: 'var(--color-background)' },
          { index: 1, value: 101, r: 5, fill: 'var(--color-background)', stroke: 'var(--color-foreground)', strokeWidth: 2 },
        ]}
        yDomain={[99, 103]}
        formatTick={() => ''}
        selected={1}
        onSelect={() => {}}
        label="Preço de teste"
        valueText="dia 2"
      />,
    )
    // A saída sozinha escolhida cresce de 5 para 7 (traço 2 para 3),
    // com o interior preenchido com o fundo; o ponto do outro dia fica em 5.
    expect(html).toContain('r="7"')
    expect(html).toContain('stroke-width="3"')
    expect(html).toContain('fill="var(--color-background)"')
    expect(html).toContain('r="5"')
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
    const chart = renderToStaticMarkup(<Chart history={history} assets={[wallet]} hidden />)
    expect(chart).toContain('Valores ocultos')
    expect(chart).not.toContain('<svg')
    expect(chart).not.toContain('108')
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
