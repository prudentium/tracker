import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { AssetValuation } from '../lib/portfolio'
import type { BtcTxEvent } from '../lib/types'
import AssetDetail, { maskSource, recentEvents } from './AssetDetail'

// Tudo inventado: nenhum saldo, origem ou movimento de ninguém.
const event = (txid: string, over: Partial<BtcTxEvent> = {}): BtcTxEvent => ({
  txid,
  kind: 'receive',
  netSats: 12_345,
  inSats: 0,
  outSats: 12_345,
  feeSats: 0,
  confirmed: true,
  time: 1_700_000_000,
  refs: [],
  ...over,
})

const val: AssetValuation = {
  asset: {
    id: 'x',
    kind: 'btc-onchain',
    label: 'Frio',
    source: 'zpubInventadoParaTesteSemValorReal123456',
    quantity: 0.01,
    avgPriceBrl: 0,
    updatedAt: new Date().toISOString(),
    addressCount: 9,
    txHistory: { source: 'zpubInventadoParaTesteSemValorReal123456', counts: [], events: [event('a')] },
  },
  valueBrl: 1000,
  valueUsd: 200,
  sats: 1_000_000,
  costUsd: 800,
  pnlUsd: 200,
  pnlPct: 0.25,
  avgPriceUsd: 80_000,
  pnlEstimated: true,
  unpricedSats: 500,
  pendingSats: 0,
}

const render = (v: AssetValuation, hidden = false) =>
  renderToStaticMarkup(
    <AssetDetail val={v} hasPrices hidden={hidden} onBack={() => {}} onEdit={() => {}} onShowPnl={() => {}} />,
  )

describe('AssetDetail', () => {
  it('mostra L/P honesto, movimentos do cache e origem mascarada', () => {
    const html = render(val)
    expect(html).toContain('estimado')
    expect(html).toContain('fora do L/P')
    expect(html).toContain('Entrada')
    expect(html).toContain('Entradas e preços')
    expect(html).toContain('Editar ativo')
    expect(html).not.toContain(val.asset.source as string)
  })

  it('modo oculto tira valores, percentual e a história inteira', () => {
    const html = render(val, true)
    expect(html).toContain('Frio')
    expect(html).not.toMatch(/1\.000|sats|%|Movimentos|>Entrada<|text-gain/)
  })

  it('manual sem custo não inventa L/P nem histórico', () => {
    const manual: AssetValuation = {
      ...val,
      asset: { id: 'm', kind: 'lightning', label: 'Bolso', quantity: 0.001, avgPriceBrl: 0 },
      costUsd: 0,
      pnlUsd: 0,
      pnlPct: NaN,
      unpricedSats: 0,
    }
    const html = render(manual)
    expect(html).toContain('Sem custo conhecido')
    expect(html).not.toContain('Movimentos')
    expect(html).not.toContain('Origem pública')
  })

  it('subtítulo não repete o título; apelido mantém o tipo', () => {
    const padrao = render({ ...val, asset: { ...val.asset, label: 'BTC on-chain' } })
    expect(padrao).toContain('Atualizado agora')
    expect(padrao).not.toContain('BTC on-chain ·')
    expect(render(val)).toContain('BTC on-chain · atualizado')
    const manual = render({ ...val, asset: { id: 'm', kind: 'lightning', label: 'Lightning', quantity: 0.001, avgPriceBrl: 0 } })
    expect(manual).toContain('>Manual<')
  })

  it('máscara e ordem: sem confirmação primeiro, depois recente', () => {
    expect(maskSource('curto')).toBe('••••')
    expect(maskSource('1234567890abcdefghij')).toBe('12345678…efghij')
    const list = recentEvents([
      event('velho', { time: 10 }),
      event('novo', { time: 20 }),
      event('pendente', { confirmed: false, time: undefined }),
    ])
    expect(list.map((e) => e.txid)).toEqual(['pendente', 'novo', 'velho'])
  })
})
