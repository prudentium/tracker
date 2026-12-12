import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { Asset } from '../lib/types'
import AssetForm, { formatEntryNotice } from './AssetForm'

// Ativos inventados: o teste é do formulário, não de saldo de ninguém.
const form = (a: Asset) =>
  renderToStaticMarkup(<AssetForm initial={a} assets={[a]} onSave={() => {}} onDelete={() => {}} onClose={() => {}} />)
const formHidden = (a: Asset) =>
  renderToStaticMarkup(<AssetForm initial={a} assets={[a]} hidden onSave={() => {}} onDelete={() => {}} onClose={() => {}} />)
const createForm = () =>
  renderToStaticMarkup(<AssetForm assets={[]} onSave={() => {}} onDelete={() => {}} onClose={() => {}} />)
const createFormHidden = () =>
  renderToStaticMarkup(<AssetForm assets={[]} hidden onSave={() => {}} onDelete={() => {}} onClose={() => {}} />)
const asset = (extra: Partial<Asset>): Asset => ({ id: 'x', kind: 'lbtc', label: 'Teste', quantity: 1, ...extra })

describe('AssetForm', () => {
  it('manual BTC: nome e sats na mesma fileira, com eco em BTC; sem preço nem dia', () => {
    const html = form(asset({ kind: 'lightning', quantity: 0.012 }))
    expect(html).toContain('grid-cols-[1.15fr_1fr]')
    expect(html).toContain('Qtd. (sats)')
    expect(html).toContain('value="1200000"')
    expect(html).toContain('≈ 0,012 BTC')
    expect(html).not.toContain('Qtd. (BTC)')
    expect(html).not.toContain('type="date"')
    expect(html).not.toContain('Dia da compra (opcional)')
    expect(html).not.toContain('Preço médio pago')
  })

  it('L-BTC: sem aumento, o campo de DePix pago não aparece', () => {
    // O campo vive no painel unificado, que só abre com entrada de sats.
    const html = form(asset({ avgPriceUsd: 90_000 }))
    expect(html).not.toContain('DePix pago')
    expect(html).not.toContain('Preço médio pago')
  })

  it('L-BTC em edição: nenhum campo de preço, nem o dia solto', () => {
    const html = form(asset({ avgPriceUsd: 90_000 }))
    expect(html).not.toContain('Dia da compra (opcional)')
    expect(html).not.toContain('type="date"')
    expect(html).not.toContain('Preço médio pago')
    expect(html).not.toContain('Nova média')
    expect(html).not.toContain('Custo real')
  })

  it('criação: lista os tipos, sem nenhum campo de preço', () => {
    // O painel do L-BTC só abre ao escolher o tipo e digitar sats, o que
    // a renderização estática não faz: aqui vale a ausência de preço.
    const html = createForm()
    expect(html).toContain('Novo ativo')
    expect(html).toContain('L-BTC (Liquid)')
    expect(html).not.toContain('DePix pago')
    expect(html).not.toContain('Preço médio pago')
    expect(html).not.toContain('Custo real')
    expect(html).not.toContain('Dia da compra')
  })

  it('Lightning em edição: mudar a quantidade é ajuste sem registro, dito na tela', () => {
    const html = form(asset({ kind: 'lightning', quantity: 0.002, topUps: [{ date: '2026-12-12', sats: 50_000 }] }))
    expect(html).toContain('Mudar a quantidade aqui só ajusta o saldo, sem data e sem registro.')
    expect(html).toContain('Recarga com data é no detalhe do ativo.')
    // A lista de recargas não vive no formulário.
    expect(html).not.toContain('50.000')
  })

  it('caixa manual tem a fileira, na unidade dela, sem custo nem data', () => {
    const html = form(asset({ kind: 'depix', quantity: 510 }))
    expect(html).toContain('grid-cols-[1.15fr_1fr]')
    expect(html).toContain('Qtd. (DePix)')
    expect(html).toContain('value="510"')
    expect(html).not.toContain('type="date"')
    expect(html).not.toContain('Preço médio pago')
  })

  it('manual: o hint do tipo aparece — DePix diz 1 DePix = R$ 1', () => {
    const html = form(asset({ kind: 'depix', quantity: 510 }))
    expect(html).toContain('Quantidade manual (1 DePix = R$ 1)')
    expect(html).toContain('O nome é só um nome. Nunca cole invoice, seed ou chave.')
  })

  it('automático: nome e origem inteiros, sem quantidade, dia ou preço', () => {
    const html = form(asset({ kind: 'btc-onchain', source: 'bc1qexemplo' }))
    expect(html).not.toContain('grid-cols-[1.15fr_1fr]')
    expect(html).not.toContain('Qtd.')
    // O histórico automático já sabe os dias; um dia só seria pior.
    expect(html).not.toContain('type="date"')
    expect(html).not.toContain('Preço médio pago')
  })

  it('oculto, editando automático: origem mascarada e travada, sem saldo atual nem prévia', () => {
    const html = formHidden(asset({ kind: 'btc-onchain', source: 'zpubInventadoParaTesteSemValorReal123456', quantity: 0.01, addressCount: 9 }))
    expect(html).toContain('••••••')
    expect(html).not.toContain('zpubInventadoParaTesteSemValorReal123456')
    expect(html).toContain('disabled')
    expect(html).not.toContain('Saldo atual')
    expect(html).not.toContain('Primeiro endereço')
    // O nome continua editável: não é valor.
    expect(html).toContain('value="Teste"')
  })

  it('oculto, editando manual: quantidade mascarada e travada, sem eco em BTC', () => {
    const html = formHidden(asset({ kind: 'lightning', quantity: 0.012 }))
    expect(html).toContain('value="••••••"')
    expect(html).not.toContain('value="1200000"')
    expect(html).not.toContain('≈ 0,012 BTC')
    expect(html).toContain('value="Teste"')
  })

  it('oculto, criando: nada guardado para esconder, os campos funcionam', () => {
    const html = createFormHidden()
    expect(html).not.toContain('••••••')
    expect(html).not.toContain('Quantidade oculta')
    expect(html).not.toContain('Origem oculta')
  })
})

describe('formatEntryNotice', () => {
  it('compra com data e DePix: sats, dia e DePix, sem custo', () => {
    expect(formatEntryNotice('compra', 12_000, '2026-01-15', 350)).toBe('Registrado: +12.000 sats · 15 jan · 350,00 DePix')
    expect(formatEntryNotice('compra', 12_000, undefined)).toBe('Registrado: +12.000 sats · sem data')
  })

  it('transferência e abertura não levam data: nada datado foi registrado', () => {
    expect(formatEntryNotice('transferencia', 12_000, '2026-01-15')).toBe('Registrado: +12.000 sats')
    expect(formatEntryNotice('abertura', 12_000, undefined)).toBe('Registrado: +12.000 sats')
  })
})
