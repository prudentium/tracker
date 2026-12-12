import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { AssetValuation } from '../lib/portfolio'
import type { Asset, BtcTxEvent, TxLabel } from '../lib/types'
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
    updatedAt: new Date().toISOString(),
    addressCount: 9,
    txHistory: { source: 'zpubInventadoParaTesteSemValorReal123456', counts: [], events: [event('a')] },
  },
  valueUsd: 200,
  sats: 1_000_000,
  pendingSats: 0,
}

const lbtc = {
  id: 'l',
  kind: 'lbtc' as const,
  label: 'L-BTC',
  quantity: 0.002,
}

const render = (
  v: AssetValuation,
  hidden = false,
  extra: {
    lbtc?: typeof lbtc
    assets?: Asset[]
    initialOpenPanel?: string | null
    initialPending?: TxLabel | 'clear' | null
    initialRevealed?: boolean
    onRelabel?: (txid: string, label: TxLabel) => void
    onClearLabel?: (txid: string) => void
    initialLightningPanel?: 'recarga' | 'ajuste' | null
  } = {},
) =>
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
      assets={extra.assets}
      onRelabel={extra.onRelabel}
      onClearLabel={extra.onClearLabel}
      onTopUp={() => undefined}
      onAdjustBalance={() => undefined}
      initialLightningPanel={extra.initialLightningPanel}
      initialOpenPanel={extra.initialOpenPanel}
      initialPending={extra.initialPending}
      initialRevealed={extra.initialRevealed}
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

  it('sem atualização: "Nunca atualizado", nunca "Atualizado nunca"', () => {
    const named = render({ ...val, asset: { ...val.asset, label: 'BTC on-chain', updatedAt: undefined } })
    expect(named).toContain('Nunca atualizado')
    expect(named).not.toContain('Atualizado nunca')
    const custom = render({ ...val, asset: { ...val.asset, updatedAt: undefined } })
    expect(custom).toContain('nunca atualizado')
    expect(custom).not.toContain('Atualizado nunca')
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

  it('transferência própria detectada lê como tal, abre o painel e não oferece ligação do Liquid', () => {
    // O mesmo txid é envio noutra carteira cadastrada e recebimento aqui:
    // mudar de bolso não é entrada, e não veio do Liquid.
    const outra: Asset = {
      id: 'y',
      kind: 'btc-onchain',
      label: 'Outra',
      quantity: 0,
      txHistory: {
        source: 'x',
        counts: [],
        events: [event('a', { kind: 'send', netSats: -10_012, inSats: 0, outSats: 10_012 })],
      },
    }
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
    const html = render(propria, false, { lbtc, assets: [propria.asset, outra] })
    expect(html).toContain('Própria carteira')
    expect(html).not.toContain('>Entrada<')
    // Própria não leva ponto nem bloco do Liquid — mas a linha abre o
    // painel de classificação, para corrigir a detecção se ela errou.
    expect(html).not.toContain('h-2 w-2')
    const painel = render(propria, false, { lbtc, assets: [propria.asset, outra], initialOpenPanel: 'a' })
    expect(painel).toContain('O que foi isto?')
    expect(painel).not.toContain('Sats que saíram do Liquid')
    // Sem a outra carteira, a mesma entrada lê como entrada comum, com ponto.
    const semDeteccao = render(propria, false, { lbtc })
    expect(semDeteccao).toContain('>Entrada<')
  })

  it('entrada vira botão com L-BTC e sem ele; o bloco do Liquid só com L-BTC', () => {
    const comLbtc = render(val, false, { lbtc, initialOpenPanel: 'a' })
    expect(comLbtc).toContain('Sats que saíram do Liquid')
    const semLbtc = render(val, false, { initialOpenPanel: 'a' })
    expect(semLbtc).toContain('O que foi isto?')
    expect(semLbtc).not.toContain('Sats que saíram do Liquid')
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

  it('painel de classificação: três opções, dica abaixo da lista, sem volta sem correção', () => {
    const html = render(val, false, { initialOpenPanel: 'a' })
    expect(html).toContain('O que foi isto?')
    expect(html).toContain('Compra')
    expect(html).toContain('Própria carteira')
    expect(html).toContain('Recebimento')
    expect(html).toContain('Toque numa entrada para corrigir a classificação.')
    // Sem correção manual, nenhuma opção marcada e sem botão de volta.
    expect(html).not.toContain('Voltar ao automático')
    expect(html).not.toContain('aria-pressed="true"')
    // Fechado, o painel não entra no HTML — mas a dica fica, como a do recibo.
    expect(render(val)).not.toContain('O que foi isto?')
    expect(render(val)).toContain('Toque numa entrada para corrigir a classificação.')
  })

  it('correção manual lê o rótulo novo com a marca, e o painel oferece a volta', () => {
    const corrigido: AssetValuation = {
      ...val,
      asset: { ...val.asset, txLabels: [{ txid: 'a', label: 'buy' }] },
    }
    const html = render(corrigido)
    expect(html).toContain('>Compra</span>')
    expect(html).toContain('· editado por você')
    expect(html).not.toContain('>Entrada<')
    const painel = render(corrigido, false, { initialOpenPanel: 'a' })
    expect(painel).toContain('Voltar ao automático')
    expect(painel).toContain('aria-pressed="true"')
  })

  it('entrada corrigida para própria perde o ponto e não oferece o Liquid', () => {
    const propria: AssetValuation = {
      ...val,
      asset: { ...val.asset, txLabels: [{ txid: 'a', label: 'own' }] },
    }
    const html = render(propria, false, { lbtc })
    expect(html).toContain('Própria carteira')
    expect(html).not.toContain('h-2 w-2')
    const painel = render(propria, false, { lbtc, initialOpenPanel: 'a' })
    expect(painel).toContain('O que foi isto?')
    expect(painel).not.toContain('Sats que saíram do Liquid')
  })

  it('entrada ligada mostra o estado do Liquid, sem as opções', () => {
    const ligado: AssetValuation = {
      ...val,
      asset: {
        ...val.asset,
        liquidLinks: [{ txid: 'a', lbtcId: 'l', sats: 12_345, feeSats: 0, date: '2023-11-14' }],
      },
    }
    const painel = render(ligado, false, { lbtc, initialOpenPanel: 'a' })
    expect(painel).toContain('Do Liquid')
    expect(painel).not.toContain('O que foi isto?')
    expect(painel).not.toContain('Voltar ao automático')
  })

  it('saída, mista, própria da cadeia e pendente não têm toque', () => {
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
    // Só a entrada confirmada é botão: ela e o Revelar da origem.
    expect((html.match(/aria-expanded/g) ?? []).length).toBe(2)
  })

  it('segundo toque: consequência escrita e Confirmar antes de gravar', () => {
    const painel = render(val, false, { initialOpenPanel: 'a', initialPending: 'own' })
    expect(painel).toContain('No gráfico de sats, este dia deixa de subir — só a taxa desce.')
    expect(painel).toContain('Confirmar')
    expect(painel).toContain('Cancelar')
    // Sem pendência, não há confirmação.
    expect(render(val, false, { initialOpenPanel: 'a' })).not.toContain('Confirmar')
  })

  it('perna gémea: reclassificar a entrada avisa que a saída muda', () => {
    const outra: Asset = {
      id: 'y',
      kind: 'btc-onchain',
      label: 'Outra',
      quantity: 0,
      txHistory: {
        source: 'x',
        counts: [],
        events: [event('a', { kind: 'send', netSats: -10_012, inSats: 0, outSats: 10_012 })],
      },
    }
    const painel = render(val, false, { assets: [val.asset, outra], initialOpenPanel: 'a', initialPending: 'buy' })
    expect(painel).toContain('No gráfico de sats, este dia passa a subir.')
    expect(painel).toContain('A outra perna passa a ler Saída.')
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

  it('origem: Copiar só com a origem revelada; oculto some Revelar e Copiar', () => {
    const source = val.asset.source as string
    // Fechada, a origem fica mascarada e não há o que copiar.
    const fechada = render(val)
    expect(fechada).toContain('Revelar')
    expect(fechada).not.toContain('Copiar')
    expect(fechada).not.toContain(source)
    // Revelada, a origem aparece e o Copiar aparece junto.
    const revelada = render(val, false, { initialRevealed: true })
    expect(revelada).toContain(source)
    expect(revelada).toContain('Copiar')
    expect(revelada).toContain('Esconder')
    // Oculto, mesmo revelada antes: máscara, sem Revelar e sem Copiar.
    const oculta = render(val, true, { initialRevealed: true })
    expect(oculta).not.toContain(source)
    expect(oculta).not.toContain('Revelar')
    expect(oculta).not.toContain('Copiar')
  })

  it('modo oculto tira valores, percentual e a história inteira', () => {
    const html = render(val, true)
    expect(html).toContain('Frio')
    expect(html).not.toMatch(/1\.000|sats|%|Movimentos|>Entrada<|text-gain/)
    expect(html).not.toContain('h-2 w-2')
    expect(html).not.toContain('Toque numa entrada')
  })

  it('manual sem L/P nem histórico: só valor e quantidade', () => {
    const manual: AssetValuation = {
      ...val,
      asset: { id: 'm', kind: 'lightning', label: 'Bolso', quantity: 0.001 },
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
        avgPriceUsd: 90_000,
        purchases: [
          { date: '2026-12-09', sats: 50_000, usdPerBtc: 90_000 },
          { date: '2026-12-10', sats: 100_000, depix: 550, usdPerBtc: 100_000 },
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
      asset: { ...lbtc.asset, purchases: [{ date: '2026-12-09', sats: 50_000, usdPerBtc: 90_000 }] },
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
        avgPriceUsd: 90_000,
        purchases: [{ sats: 50_000, usdPerBtc: 90_000 }],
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
    const manual = render({ ...val, asset: { id: 'm', kind: 'lightning', label: 'Lightning', quantity: 0.001 } })
    expect(manual).toContain('>Manual<')
  })

  it('Lightning: lista de recargas, botões e a frase do gasto', () => {
    const ln: AssetValuation = {
      ...val,
      asset: {
        id: 'ln',
        kind: 'lightning',
        label: 'Lightning',
        quantity: 0.002,
        topUps: [
          { sats: 10_000 },
          { date: '2026-12-12', sats: 50_000, reason: 'da BlueWallet' },
        ],
      },
    }
    const html = render(ln)
    expect(html).toContain('Saldo para gastar, ajustado à mão.')
    expect(html).toContain('Recarregar')
    expect(html).toContain('Ajustar saldo')
    expect(html).toContain('12/12/2026')
    expect(html).toContain('da BlueWallet')
    expect(html).toContain('+50.000 sats')
    expect(html).toContain('sem data')
    expect(html).toContain('+10.000 sats')
    expect(html).toContain('Gasto do dia a dia não aparece aqui. Só a recarga.')
    // Mais recente primeiro, sem data por último.
    expect(html.indexOf('+50.000 sats')).toBeLessThan(html.indexOf('+10.000 sats'))
  })

  it('Lightning sem recarga: lista vazia dita e saldo inicial sem data', () => {
    const ln: AssetValuation = {
      ...val,
      asset: { id: 'ln', kind: 'lightning', label: 'Lightning', quantity: 0.0015 },
    }
    const html = render(ln)
    expect(html).toContain('Saldo inicial, sem data.')
    expect(html).toContain('Nada registrado ainda. Recarregue para começar.')
  })

  it('Lightning oculto: recargas, valores e botões somem do DOM', () => {
    const ln: AssetValuation = {
      ...val,
      asset: {
        id: 'ln',
        kind: 'lightning',
        label: 'Lightning',
        quantity: 0.002,
        topUps: [{ date: '2026-12-12', sats: 50_000, reason: 'da BlueWallet' }],
      },
    }
    const html = render(ln, true)
    expect(html).not.toContain('Recarregar')
    expect(html).not.toContain('Ajustar saldo')
    expect(html).not.toContain('da BlueWallet')
    expect(html).not.toContain('50.000')
    expect(html).not.toContain('Saldo para gastar')
  })

  it('Lightning: painéis de recarga e de ajuste dizem o que fazem', () => {
    const ln: AssetValuation = {
      ...val,
      asset: { id: 'ln', kind: 'lightning', label: 'Lightning', quantity: 0.002 },
    }
    const recarga = render(ln, false, { initialLightningPanel: 'recarga' })
    expect(recarga).toContain('Quantos sats?')
    expect(recarga).toContain('Dia da recarga')
    expect(recarga).toContain('Não marca gráfico nenhum.')
    expect(recarga).toContain('De onde veio? (opcional)')
    expect(recarga).toContain('Salvar recarga')
    const ajuste = render(ln, false, { initialLightningPanel: 'ajuste' })
    expect(ajuste).toContain('Saldo novo (sats)')
    expect(ajuste).toContain('Sem data e sem registro: só o número muda.')
    expect(ajuste).toContain('Salvar ajuste')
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
