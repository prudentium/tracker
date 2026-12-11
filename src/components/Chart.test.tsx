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
    // Período agora é tocar-e-escolher: o botão compacto mostra o atual
    // (1M) e o menu fechado não lista as opções no DOM.
    expect(html).toContain('aria-label="Período: 1M"')
    expect(html).not.toContain('>1S</button>')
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

  it('seletor compacto de período ao lado da leitura e eixo em português curto', () => {
    const html = renderToStaticMarkup(<Chart history={history} assets={[wallet]} hidden={false} />)
    expect(html.indexOf('aria-label="Período: 1M"')).toBeLessThan(html.indexOf('role="slider"'))
    expect(html).toContain('20 nov')
    expect(html).toContain('9 dez')
    expect(html).not.toContain('20/11')
    // Sem gráfico, sem seletor.
    expect(renderToStaticMarkup(<Chart assets={[wallet]} hidden={false} />)).not.toContain('Período:')
  })

  it('seletor de vista: a home abre no preço; "Tudo" só existe no sats', () => {
    const html = renderToStaticMarkup(<Chart history={history} assets={[wallet]} hidden={false} />)
    expect(html).toContain('>Preço</button>')
    expect(html).toContain('>Sats</button>')
    expect(html).not.toContain('>Tudo</button>')
    // Vista de preço por padrão: variação do período e marcadores.
    expect(html).toContain('em 1M')
    // Menu aberto no preço: quatro períodos, sem "Tudo".
    const menuPreco = renderToStaticMarkup(<Chart history={history} assets={[wallet]} hidden={false} periodOpen />)
    for (const label of ['1S', '1M', '3M', '1A']) expect(menuPreco).toContain(`>${label}<`)
    expect(menuPreco).not.toContain('>Tudo<')
  })

  it('vista de sats: degraus, total agora e variação em sats, sem marcadores nem médio', () => {
    // Cobertura completa: contagem e saldo batem com o evento.
    const satsWallet: Asset = {
      id: 'w', kind: 'btc-onchain', label: 'BTC', quantity: 0.0001, avgPriceBrl: 0,
      txHistory: {
        source: 'x',
        counts: [{ ref: '0/0', chain: 1, mempool: 0, chainSats: 10_000, complete: true }],
        events: [
          {
            txid: 'a'.repeat(64), kind: 'receive', netSats: 10_000, inSats: 10_000, outSats: 0, feeSats: 0,
            confirmed: true, time: Math.floor(new Date(2026, 11, 8, 12).getTime() / 1000), refs: ['0/0'],
          },
        ],
      },
    }
    const lbtc: Asset = {
      id: 'l', kind: 'lbtc', label: 'L-BTC', quantity: 0.00012, avgPriceBrl: 0,
      purchases: [{ date: '2026-12-05', sats: 12_000 }],
    }
    const html = renderToStaticMarkup(
      <Chart history={history} assets={[satsWallet, lbtc]} initialView="sats" hidden={false} />,
    )
    // Menu aberto no sats: cinco períodos, com o "Tudo".
    const menu = renderToStaticMarkup(
      <Chart history={history} assets={[satsWallet, lbtc]} initialView="sats" hidden={false} periodOpen />,
    )
    expect(menu).toContain('>Tudo<')
    // Total agora (22 mil) e variação do período em sats, sem porcentagem de preço.
    expect(html).toContain('22.000 sats')
    expect(html).toContain('em Tudo')
    // Total e variação em linhas próprias: o cabeçalho não colide com o controle.
    expect(html).toContain('>22.000 sats</p>')
    expect(html).toContain('>+22.000 em Tudo</p>')
    expect(html).not.toContain('médio')
    // Degraus, não diagonal: o caminho usa H e V, nunca L entre níveis.
    expect(html).toContain(' H')
    expect(html).toContain(' V')
    // Sem marcadores de entrada/saída: a linha já é os eventos.
    expect(html).not.toContain('fill="var(--color-foreground)"')
  })

  it('vista de sats: eixo com dias quando o intervalo é curto, sem rótulo repetido', () => {
    // "Tudo" de 20 dias: mês+ano repetia "nov 26" três vezes seguidas.
    // Total 59.361 sats, entradas em nov/dez, hoje 09/12 (relógio falso).
    const mk = (txid: string, day: number, month: number, netSats: number) => ({
      txid: txid.repeat(64),
      kind: 'receive' as const,
      netSats,
      inSats: netSats,
      outSats: 0,
      feeSats: 0,
      confirmed: true,
      time: Math.floor(new Date(2026, month, day, 12).getTime() / 1000),
      refs: ['0/0'],
    })
    const curto: Asset = {
      id: 'w', kind: 'btc-onchain', label: 'BTC', quantity: 0.00059361, avgPriceBrl: 0,
      txHistory: {
        source: 'x',
        counts: [{ ref: '0/0', chain: 4, mempool: 0, chainSats: 59_361, complete: true }],
        events: [mk('a', 20, 10, 20_000), mk('b', 25, 10, 15_000), mk('c', 5, 11, 12_000), mk('d', 8, 11, 12_361)],
      },
    }
    const html = renderToStaticMarkup(
      <Chart history={history} assets={[curto]} initialView="sats" hidden={false} />,
    )
    for (const label of ['19 nov', '26 nov', '2 dez', '9 dez']) expect(html).toContain(`>${label}</text>`)
    expect(html).not.toContain('nov 26')
    // Total e variação em linhas próprias, sem nada cortado.
    expect(html).toContain('>59.361 sats</p>')
    expect(html).toContain('>+59.361 em Tudo</p>')
  })

  it('degraus: o último nível corre até a borda direita do gráfico', () => {
    const html = renderToStaticMarkup(
      <ScrubChart
        xs={[0, 1, 2]}
        series={[{ values: [0, 10, 10], color: 'var(--color-primary)', step: true, fill: 0.08 }]}
        yDomain={[0, 12]}
        formatTick={() => ''}
        selected={null}
        onSelect={() => {}}
        label="Sats de teste"
        valueText="fim"
      />,
    )
    // Largura inicial 360: a borda direita do desenho é 352 (360 − 8).
    // Sem a extensão, o último nível morria no último ponto, colado na
    // borda, com cara de cortado.
    expect(html).toContain('H352')
  })

  it('eixo nunca repete o mesmo rótulo duas vezes seguidas', () => {
    const html = renderToStaticMarkup(
      <ScrubChart
        xs={[0, 1, 2, 3]}
        series={[{ values: [1, 2, 3, 4], color: 'var(--color-primary)' }]}
        yDomain={[0, 5]}
        formatTick={() => 'nov 26'}
        selected={null}
        onSelect={() => {}}
        label="Preço de teste"
        valueText="fim"
      />,
    )
    expect(html.split('>nov 26</text>').length - 1).toBe(1)
  })

  it('vista de sats: avisos de Liquid por marcar e de cobertura parcial', () => {
    // Entrada parecida com o L-BTC, sem marcação: o total pode contar 2×.
    const lbtc: Asset = {
      id: 'l', kind: 'lbtc', label: 'L-BTC', quantity: 0.0001, avgPriceBrl: 0,
      purchases: [{ date: '2026-12-05', sats: 10_000 }],
    }
    const naoLigado = renderToStaticMarkup(
      <Chart history={history} assets={[wallet, lbtc]} initialView="sats" hidden={false} />,
    )
    expect(naoLigado).toContain('Transferência do Liquid por marcar')
    expect(naoLigado).toContain('contar os sats duas vezes')
    // O wallet do teste tem contagem vazia com eventos: parcial dito.
    expect(naoLigado).toContain('Ainda faltam movimentos antigos')
  })

  it('vista de sats vazia: sem eventos com data, nada inventado', () => {
    const html = renderToStaticMarkup(<Chart history={history} assets={[]} initialView="sats" hidden={false} />)
    expect(html).toContain('Sem eventos com data')
    expect(html).not.toContain('<svg')
  })

  it('modo oculto some com o seletor e a pílula junto com o gráfico', () => {
    const lbtc: Asset = {
      id: 'l', kind: 'lbtc', label: 'L-BTC', quantity: 0.00012, avgPriceBrl: 0,
      purchases: [{ date: '2026-12-05', sats: 12_000 }],
    }
    const html = renderToStaticMarkup(
      <Chart history={history} assets={[wallet, lbtc]} initialView="sats" hidden />,
    )
    expect(html).toContain('Valores ocultos')
    expect(html).not.toContain('<svg')
    expect(html).not.toContain('>Sats</button>')
    expect(html).not.toContain('>Tudo</button>')
    expect(html).not.toContain('Período')
    expect(html).not.toContain('12.000')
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
