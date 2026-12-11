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
  pendingSats: 0,
}

const lbtc = {
  id: 'l',
  kind: 'lbtc' as const,
  label: 'L-BTC',
  quantity: 0.002,
  avgPriceBrl: 0,
}

const render = (v: AssetValuation, hidden = false, extra: { lbtc?: typeof lbtc; ownTxids?: Set<string> } = {}) =>
  renderToStaticMarkup(
    <AssetDetail
      val={v}
      hasPrices
      hidden={hidden}
      onBack={() => {}}
      onEdit={() => {}}
      lbtc={extra.lbtc}
      onLink={() => undefined}
      onUnlink={() => {}}
      ownTxids={extra.ownTxids}
    />,
  )

describe('AssetDetail', () => {
  it('sem seção de L/P nem folha: valor, movimentos do cache, origem mascarada', () => {
    const html = render(val)
    expect(html).toContain('Entrada')
    expect(html).toContain('Editar ativo')
    expect(html).not.toContain('L/P')
    expect(html).not.toContain('Entradas e preços')
    expect(html).not.toContain('estimado')
    expect(html).not.toContain('médio')
    expect(html).not.toContain('fora do L/P')
    expect(html).not.toContain(val.asset.source as string)
  })

  it('Movimentos: ponto cheio na entrada, anel na saída, nenhum em própria/mista', () => {
    const varios: AssetValuation = {
      ...val,
      asset: {
        ...val.asset,
        txHistory: {
          source: 'x',
          counts: [],
          events: [
            event('a', { kind: 'receive' }),
            event('b', { kind: 'send', netSats: -5_000, inSats: 5_000, outSats: 0 }),
            event('c', { kind: 'self', netSats: 0, inSats: 0, outSats: 0 }),
            event('d', { kind: 'mixed', netSats: 100, inSats: 100, outSats: 0 }),
            event('e', { kind: 'receive', confirmed: false, time: undefined }),
          ],
        },
      },
    }
    const html = render(varios)
    // Cheio = entrou, oco = saiu: a mesma gramática do gráfico, sem cor semântica.
    expect(html).toContain('bg-foreground')
    expect(html).toContain('border-foreground')
    expect((html.match(/h-2 w-2/g) ?? []).length).toBe(3)
    // O ponto fica onde estava no #53: sem deslocamento para a esquerda.
    expect(html).not.toContain('-translate-x-2')
    // Pendente perde metade da opacidade; nada de verde/vermelho de direção.
    expect(html).toContain('opacity-50')
    expect(html).not.toContain('text-gain')
    expect(html).not.toContain('text-loss')
  })

  it('transferência própria detectada lê como tal e não oferece ligação do Liquid', () => {
    // O mesmo txid é envio noutra carteira cadastrada e recebimento aqui:
    // mudar de bolso não é entrada, e não veio do Liquid.
    const propria: AssetValuation = {
      ...val,
      asset: {
        ...val.asset,
        txHistory: {
          source: 'x',
          counts: [],
          events: [event('a', { kind: 'receive', netSats: 10_000 })],
        },
      },
    }
    const html = render(propria, false, { lbtc, ownTxids: new Set(['a']) })
    expect(html).toContain('Própria carteira')
    expect(html).not.toContain('>Entrada<')
    // Própria não leva ponto nem botão de ligação: a linha é comum, e o
    // único aria-expanded da tela é o do Revelar da origem.
    expect(html).not.toContain('h-2 w-2')
    expect((html.match(/aria-expanded/g) ?? []).length).toBe(1)
    // Sem detecção, a mesma entrada lê como entrada comum, com ponto e botão.
    const semDeteccao = render(propria, false, { lbtc })
    expect(semDeteccao).toContain('>Entrada<')
    expect((semDeteccao.match(/aria-expanded/g) ?? []).length).toBe(2)
  })

  it('entrada com L-BTC vira botão para ligar; sem L-BTC, linha comum', () => {
    const comLbtc = render(val, false, { lbtc })
    // A linha da entrada é botão (abre o painel): dois aria-expanded na
    // tela, o da linha e o do Revelar. Sem L-BTC, só o do Revelar.
    expect(comLbtc).toContain('aria-expanded="false"')
    expect((comLbtc.match(/aria-expanded/g) ?? []).length).toBe(2)
    expect((render(val).match(/aria-expanded/g) ?? []).length).toBe(1)
  })

  it('entrada já ligada mostra "· do Liquid" na linha', () => {
    const ligado: AssetValuation = {
      ...val,
      asset: {
        ...val.asset,
        liquidLinks: [{ txid: 'a', lbtcId: 'l', sats: 12_345, feeSats: 0, date: '2023-11-14' }],
      },
    }
    expect(render(ligado, false, { lbtc })).toContain('· do Liquid')
    expect(render(val, false, { lbtc })).not.toContain('· do Liquid')
  })

  it('aviso de cobertura só quando o histórico está incompleto', () => {
    const parcial: AssetValuation = {
      ...val,
      coverage: { partial: true, reason: 'incompleto', known: 1, total: 60 },
    }
    expect(render(parcial)).toContain('Ainda faltam movimentos antigos — atualize para continuar.')
    const completo: AssetValuation = {
      ...val,
      coverage: { partial: false, known: 1, total: 1 },
    }
    expect(render(completo)).not.toContain('Ainda faltam movimentos antigos')
    expect(render(val)).not.toContain('Ainda faltam movimentos antigos')
  })

  it('modo oculto tira valores, percentual e a história inteira', () => {
    const html = render(val, true)
    expect(html).toContain('Frio')
    expect(html).not.toMatch(/1\.000|sats|%|Movimentos|>Entrada<|text-gain/)
    expect(html).not.toContain('h-2 w-2')
  })

  it('manual sem L/P nem histórico: só valor e quantidade', () => {
    const manual: AssetValuation = {
      ...val,
      asset: { id: 'm', kind: 'lightning', label: 'Bolso', quantity: 0.001, avgPriceBrl: 0 },
    }
    const html = render(manual)
    expect(html).toContain('Bolso')
    expect(html).not.toContain('L/P')
    expect(html).not.toContain('Sem custo conhecido')
    expect(html).not.toContain('Movimentos')
    expect(html).not.toContain('Origem pública')
  })

  it('L-BTC mostra o recibo completo, mais recente primeiro, sem custo; oculto esconde', () => {
    const lbtc: AssetValuation = {
      ...val,
      asset: {
        id: 'l',
        kind: 'lbtc',
        label: 'L-BTC',
        quantity: 0.01,
        avgPriceBrl: 0,
        avgPriceUsd: 90_000,
        purchases: [
          { date: '2026-12-09', sats: 50_000, usdPerBtc: 90_000, real: false },
          { date: '2026-12-10', sats: 100_000, depix: 550, usdPerBtc: 100_000, real: true },
        ],
      },
    }
    const html = render(lbtc)
    // Resumo no formato do PR C, com o DePix da última; o fragmento de
    // custo some mesmo com preço guardado e congelado no cofre.
    expect(html).toContain('2 compras · última em 10/12/2026: 100.000 sats · 550,00 DePix')
    expect(html).not.toContain('custo real')
    expect(html).not.toContain('mercado na entrada')
    // Lista completa, mais recente primeiro, com data, sats e DePix.
    expect(html).toContain('09/12/2026')
    expect(html).toContain('10/12/2026')
    expect(html.indexOf('10/12/2026')).toBeLessThan(html.indexOf('09/12/2026'))
    expect(html).toContain('50.000 sats')
    expect(html).toContain('100.000 sats')
    expect(html).toContain('550,00 DePix')
    expect(html).toContain('sem DePix')
    expect(html).toContain('Toque numa compra para editar ou apagar.')
    expect(render(lbtc, true)).not.toContain('compras')
    const uma: AssetValuation = {
      ...lbtc,
      asset: { ...lbtc.asset, purchases: [{ date: '2026-12-09', sats: 50_000, usdPerBtc: 90_000, real: false }] },
    }
    expect(render(uma)).toContain('1 compra · última em 09/12/2026: 50.000 sats')
    expect(render(uma)).not.toContain('mercado na entrada')
  })

  it('L-BTC: compra sem data mostra "sem data", não inventa dia, e fica por último', () => {
    const semData: AssetValuation = {
      ...val,
      asset: {
        id: 'l',
        kind: 'lbtc',
        label: 'L-BTC',
        quantity: 0.01,
        avgPriceBrl: 0,
        avgPriceUsd: 90_000,
        purchases: [{ sats: 50_000, usdPerBtc: 90_000, real: false }],
      },
    }
    const html = render(semData)
    expect(html).toContain('1 compra · última sem data: 50.000 sats')
    expect(html).not.toContain('última em')
    const duas: AssetValuation = {
      ...semData,
      asset: {
        ...semData.asset,
        purchases: [
          { sats: 10_000 },
          { date: '2026-12-09', sats: 20_000 },
        ],
      },
    }
    const htmlDuas = render(duas)
    expect(htmlDuas.indexOf('09/12/2026')).toBeLessThan(htmlDuas.indexOf('sem data'))
  })

  it('L-BTC: compra sem preço guardado não afirma origem de custo', () => {
    const semPreco: AssetValuation = {
      ...val,
      asset: {
        id: 'l',
        kind: 'lbtc',
        label: 'L-BTC',
        quantity: 0.01,
        avgPriceBrl: 0,
        avgPriceUsd: 90_000,
        purchases: [{ date: '2026-12-10', sats: 50_000, depix: 350 }],
      },
    }
    const html = render(semPreco)
    expect(html).toContain('1 compra · última em 10/12/2026: 50.000 sats · 350,00 DePix')
    expect(html).not.toContain('custo real')
    expect(html).not.toContain('mercado na entrada')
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
