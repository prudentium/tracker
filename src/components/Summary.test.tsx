import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import Summary from './Summary'

// Totais inventados.
const total = { usd: 1000, sats: 100_000 }
const render = (t: typeof total, unpriced = false, hidden = false) =>
  renderToStaticMarkup(<Summary total={t} unpriced={unpriced} hidden={hidden} />)

describe('Summary', () => {
  it('só total e lente: sem pílula de L/P, sem est. nem parcial', () => {
    const html = render(total)
    expect(html).toContain('Patrimônio')
    expect(html).toContain('US$')
    expect(html).not.toContain('est.')
    expect(html).not.toContain('parcial')
    expect(html).not.toContain('estimado')
    expect(html).not.toContain('+US$')
  })

  it('oculto: o total lê "saldos ocultos" para o leitor de tela', () => {
    const html = render(total, false, true)
    expect(html).toContain('saldos ocultos')
    expect(html).toContain('aria-hidden')
    expect(html).not.toContain('1.000')
  })

  it('sem preço, com saldo: o total é "Sem preço ainda", nunca US$ 0,00', () => {
    const html = render({ usd: 0, sats: 0 }, true)
    expect(html).toContain('Sem preço ainda')
    expect(html).not.toContain('US$\u00a00,00')
    expect(html).not.toContain('0 sats')
    // A ressalva miúda ao lado de "Patrimônio" saiu: o número grande já diz.
    expect(html).not.toContain('· sem preço')
  })

  it('zero de verdade, com preço: o total continua US$ 0,00', () => {
    const html = render({ usd: 0, sats: 0 })
    // O "US$" vai num span e o número noutro; o que prova o zero é o 0,00.
    expect(html).toContain('0,00')
    expect(html).not.toContain('Sem preço ainda')
  })

  it('oculto e sem preço: os pontos, não "Sem preço ainda"', () => {
    const html = render({ usd: 0, sats: 0 }, true, true)
    expect(html).toContain('saldos ocultos')
    expect(html).not.toContain('Sem preço ainda')
  })

  it('mostra o cartão Para gastar com o Lightning fora do total', () => {
    const html = renderToStaticMarkup(
      <Summary total={{ usd: 50_000, sats: 50_000_000 }} unpriced={false} hidden={false} spending={{ sats: 150_000, usd: 150 }} />,
    )
    expect(html).toContain('Para gastar')
    expect(html).toContain('Lightning')
    expect(html).toContain('150.000 sats')
    expect(html).toContain('150,00')
    // O total continua sendo só o guardado.
    expect(html).toContain('50.000,00')
  })

  it('sem Lightning não há cartão Para gastar', () => {
    const html = render(total)
    expect(html).not.toContain('Para gastar')
  })

  it('em modo oculto o cartão Para gastar não vaza os valores', () => {
    const html = renderToStaticMarkup(
      <Summary total={{ usd: 50_000, sats: 50_000_000 }} unpriced={false} hidden spending={{ sats: 150_000, usd: 150 }} />,
    )
    expect(html).toContain('Para gastar')
    expect(html).not.toContain('150.000')
    expect(html).not.toContain('150,00')
  })

  it('sem preço, o cartão Para gastar diz sem preço em vez de US$ 0,00', () => {
    const html = renderToStaticMarkup(
      <Summary total={{ usd: 50_000, sats: 50_000_000 }} unpriced={false} hidden={false} spending={{ sats: 150_000 }} />,
    )
    expect(html).toContain('sem preço')
    expect(html).not.toContain('US$\u00a00,00')
  })
})
