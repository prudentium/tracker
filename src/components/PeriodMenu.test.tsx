import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import PeriodMenu from './PeriodMenu'

// Valores inventados, como nos outros testes de tela.
const PRICE: [string, string][] = [['1s', '1S'], ['1m', '1M'], ['3m', '3M'], ['1a', '1A']]
const SATS: [string, string][] = [...PRICE, ['all', 'Tudo']]

describe('seletor compacto de período', () => {
  it('fechado mostra só o período atual com seta; aberto lista as opções com a atual marcada', () => {
    const fechado = renderToStaticMarkup(
      <PeriodMenu value="1m" options={PRICE} onChange={() => {}} label="Período" />,
    )
    expect(fechado).toContain('aria-label="Período: 1M"')
    expect(fechado).toContain('aria-expanded="false"')
    expect(fechado).not.toContain('>1S</button>')
    expect(fechado).not.toContain('role="menu"')
    const aberto = renderToStaticMarkup(
      <PeriodMenu value="1m" options={PRICE} onChange={() => {}} label="Período" defaultOpen />,
    )
    expect(aberto).toContain('aria-expanded="true"')
    expect(aberto).toContain('role="menu"')
    // A opção marcada leva o check em SVG depois do texto, então o
    // rótulo fecha com "<" e não com "</button>".
    for (const label of ['1S', '1M', '3M', '1A']) expect(aberto).toContain(`>${label}<`)
    expect(aberto).not.toContain('>Tudo<')
    // A atual leva o check; as outras, não.
    expect(aberto).toContain('aria-checked="true"')
    expect(aberto).toContain('aria-checked="false"')
  })

  it('no sats o menu ganha o "Tudo"; no preço, não', () => {
    const sats = renderToStaticMarkup(
      <PeriodMenu value="all" options={SATS} onChange={() => {}} label="Período" defaultOpen />,
    )
    expect(sats).toContain('aria-label="Período: Tudo"')
    expect(sats).toContain('>Tudo<')
    for (const label of ['1S', '1M', '3M', '1A']) expect(sats).toContain(`>${label}<`)
  })

  it('botão e opções com alvo mínimo de 44 pt', () => {
    const html = renderToStaticMarkup(
      <PeriodMenu value="1m" options={PRICE} onChange={() => {}} label="Período" defaultOpen />,
    )
    // Botão do período e cada opção com min-h-11.
    expect(html.match(/min-h-11/g)?.length).toBeGreaterThanOrEqual(5)
  })
})
