import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Asset, BtcHistoryCount, BtcTxEvent, PriceHistory } from '../lib/types'
import Goals from './Goals'
import Snapshot from './Snapshot'

// Valores e datas inventados.
const noon = (y: number, m: number, d: number) => Math.floor(new Date(y, m - 1, d, 12).getTime() / 1000)
const ev = (
  txid: string,
  time: number,
  netSats: number,
  kind: BtcTxEvent['kind'] = 'receive',
  confirmed = true,
): BtcTxEvent => ({
  txid: txid.repeat(64).slice(0, 64), kind, netSats, inSats: Math.max(netSats, 0), outSats: Math.max(-netSats, 0),
  feeSats: 0, confirmed, time: confirmed ? time : undefined, refs: ['0/0'],
})
// Carteira com cobertura completa: contagem e saldo batem com os eventos.
const wallet = (id: string, qtyBtc: number, events: BtcTxEvent[], extra: Partial<Asset> = {}): Asset => {
  const counts: BtcHistoryCount[] = [
    {
      ref: '0/0',
      chain: events.filter((e) => e.confirmed).length,
      mempool: 0,
      chainSats: events.filter((e) => e.confirmed).reduce((s, e) => s + e.netSats, 0),
      complete: true,
    },
  ]
  return {
    id, kind: 'btc-onchain', label: 'BTC', quantity: qtyBtc,
    txHistory: { source: 'x', counts, events },
    ...extra,
  }
}
const history: PriceHistory = {
  fetchedAt: '2026-12-09T12:00:00.000Z',
  btcUsd: [
    ['2026-12-01', 100_000],
    ['2026-12-03', 110_000],
    ['2026-12-08', 108_000],
    ['2026-12-09', 105_000],
  ],
  usdcBrl: [],
}
const moves = [
  ev('a', noon(2026, 12, 3), 10_000),
  ev('b', noon(2026, 12, 5), -2_000, 'send'),
]
const assets = [wallet('w', 0.00008, moves)]

describe('snapshot de patrimônio numa data na tela', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 11, 9, 18, 0, 0))
  })
  afterEach(() => vi.useRealTimers())

  it('abre em ontem, com o total, a data por extenso e as ressalvas — sem digitar nada', () => {
    const html = renderToStaticMarkup(
      <Snapshot assets={assets} history={history} hidden={false} onBack={() => {}} onToday={() => {}} />,
    )
    // Ontem (08/12): 8.000 sats × US$ 108.000 = US$ 8,64.
    expect(html).toContain('8,64')
    expect(html).toContain('8 de dez. de 2026')
    expect(html).toContain('Patrimônio numa data')
    expect(html).toContain('Só BTC on-chain · aprox.')
    expect(html).toContain('L-BTC e DePix só no total de hoje.')
    expect(html).toContain('Lightning fica fora: é para gastar.')
    expect(html).toContain('Preço de mercado do dia, não o que você pagou.')
    expect(html).toContain('Não é documento fiscal. Não use para imposto.')
    expect(html).toContain('Ver hoje')
    // O campo já vem em ontem, com teto em ontem.
    expect(html).toContain('value="2026-12-08"')
    expect(html).toContain('max="2026-12-08"')
    // Cartão com os sats e o valor em dólar; sem USDC, sem segunda coluna.
    expect(html).toContain('8.000 sats')
    expect(html).not.toContain('USDC')
  })

  it('dia sem ponto: o preço vizinho com a data dita', () => {
    const html = renderToStaticMarkup(
      <Snapshot assets={assets} history={history} hidden={false} onBack={() => {}} onToday={() => {}} initialDate="2026-12-04" />,
    )
    expect(html).toContain('11,00')
    expect(html).toContain('4 de dez. de 2026')
    expect(html).toContain('Preço de 03/12/2026')
  })

  it('sem preço nem a 3 dias: os sats com "sem preço", sem total em dólar', () => {
    const old: PriceHistory = { ...history, btcUsd: [['2026-11-09', 90_000]] }
    const html = renderToStaticMarkup(
      <Snapshot assets={assets} history={old} hidden={false} onBack={() => {}} onToday={() => {}} initialDate="2026-12-08" />,
    )
    expect(html).toContain('8.000 sats')
    expect(html).toContain('sem preço')
    expect(html).not.toContain('8,64')
  })

  it('antes do primeiro dia coberto: o aviso, sem número inventado', () => {
    const partial: Asset = {
      id: 'w', kind: 'btc-onchain', label: 'BTC', quantity: 0.00008,
      txHistory: {
        source: 'x',
        counts: [{ ref: '0/0', chain: 5, mempool: 0, chainSats: 8_000, complete: false }],
        events: moves,
      },
    }
    const html = renderToStaticMarkup(
      <Snapshot assets={[partial]} history={history} hidden={false} onBack={() => {}} onToday={() => {}} initialDate="2026-12-01" />,
    )
    expect(html).toContain('Ainda faltam movimentos antigos — atualize para continuar.')
    expect(html).not.toContain('8.000 sats')
    expect(html).toContain('min="2026-12-03"')
  })

  it('sem série: pede atualização; sem on-chain: sem registros ainda', () => {
    const noSeries = renderToStaticMarkup(
      <Snapshot assets={assets} hidden={false} onBack={() => {}} onToday={() => {}} />,
    )
    expect(noSeries).toContain('Atualize para buscar os preços.')
    expect(noSeries).not.toContain('8.000 sats')
    const noData = renderToStaticMarkup(
      <Snapshot assets={[]} history={history} hidden={false} onBack={() => {}} onToday={() => {}} />,
    )
    expect(noData).toContain('Sem registros ainda')
  })

  it('USDC de hoje fica à parte, fora do número', () => {
    const html = renderToStaticMarkup(
      <Snapshot assets={assets} history={history} usdcUsd={25.5} hidden={false} onBack={() => {}} onToday={() => {}} />,
    )
    expect(html).toContain('USDC · hoje')
    expect(html).toContain('25,50')
    expect(html).toContain('fora do total')
    // O total continua US$ 8,64 — não soma os US$ 25,50.
    expect(html).not.toContain('34,14')
  })

  it('Liquid por marcar: o aviso de dupla contagem, sem mudar o número on-chain', () => {
    const lbtc: Asset = { id: 'l', kind: 'lbtc', label: 'L-BTC', quantity: 0.00015 }
    const html = renderToStaticMarkup(
      <Snapshot
        assets={[wallet('w', 0.00015, [ev('t', noon(2026, 12, 4), 15_000)]), lbtc]}
        history={history}
        hidden={false}
        onBack={() => {}}
        onToday={() => {}}
        initialDate="2026-12-04"
      />,
    )
    expect(html).toContain('Transferência do Liquid por marcar — este número pode contar os sats duas vezes.')
    expect(html).toContain('16,50')
  })

  it('modo oculto: a tela some inteira, sem número nem campo de data', () => {
    const html = renderToStaticMarkup(
      <Snapshot assets={assets} history={history} hidden onBack={() => {}} onToday={() => {}} />,
    )
    expect(html).toContain('Valores ocultos')
    expect(html).not.toContain('8,64')
    expect(html).not.toContain('8.000 sats')
    expect(html).not.toContain('type="date"')
    // Voltar não é dado: o botão fica.
    expect(html).toContain('Acúmulo')
  })

  it('a linha de entrada no Acúmulo abre o snapshot e fica visível até com saldos ocultos', () => {
    const shown = renderToStaticMarkup(
      <Goals btcSats={123_456} snapshots={[]} hidden={false} onGoal={() => {}} onSnapshot={() => {}} />,
    )
    expect(shown).toContain('Patrimônio numa data')
    const hidden = renderToStaticMarkup(
      <Goals btcSats={123_456} snapshots={[]} hidden onGoal={() => {}} onSnapshot={() => {}} />,
    )
    expect(hidden).toContain('Patrimônio numa data')
    expect(hidden).not.toContain('123')
  })
})
