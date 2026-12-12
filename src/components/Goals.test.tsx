import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { Snapshot } from '../lib/types'
import Goals, { goalEditText } from './Goals'

// Tudo inventado: nenhuma meta ou registro de ninguém.
const render = (over: {
  goal?: number
  hidden?: boolean
  initialEditing?: boolean
  initialConfirmDelete?: boolean
  snapshots?: Snapshot[]
  hasLightning?: boolean
} = {}) =>
  renderToStaticMarkup(
    <Goals
      btcSats={500_000}
      goal={'goal' in over ? over.goal : 1_000_000}
      snapshots={over.snapshots ?? []}
      hidden={over.hidden ?? false}
      hasLightning={over.hasLightning}
      onGoal={() => {}}
      onSnapshot={() => {}}
      initialEditing={over.initialEditing}
      initialConfirmDelete={over.initialConfirmDelete}
    />,
  )

describe('goalEditText', () => {
  it('visível pré-preenche a meta; oculto abre vazio', () => {
    expect(goalEditText(1_000_000, false)).toBe('1000000')
    expect(goalEditText(1_000_000, true)).toBe('')
    expect(goalEditText(undefined, false)).toBe('')
    expect(goalEditText(undefined, true)).toBe('')
  })
})

describe('Goals', () => {
  it('editor aberto: visível mostra a meta, oculto não pré-preenche', () => {
    expect(render({ initialEditing: true })).toContain('value="1000000"')
    const oculta = render({ initialEditing: true, hidden: true })
    expect(oculta).toContain('value=""')
    // O "1000000" do placeholder é exemplo fixo; o valor é o que não pode vazar.
    expect(oculta).not.toContain('value="1000000"')
  })

  it('apagar a meta pede confirmação na tela, sem apagar direto', () => {
    const html = render({ initialEditing: true, initialConfirmDelete: true })
    expect(html).toContain('Apagar a meta de')
    expect(html).toContain('Apagar meta')
    expect(html).toContain('Cancelar')
    // Sem a confirmação, o bloco não entra no HTML.
    expect(render({ initialEditing: true })).not.toContain('Apagar a meta de')
    expect(render()).not.toContain('Apagar a meta de')
  })

  it('oculto: a confirmação não revela a meta', () => {
    const html = render({ initialEditing: true, initialConfirmDelete: true, hidden: true })
    expect(html).toContain('Apagar a meta de ••••••?')
    expect(html).not.toContain('value="1000000"')
  })

  it('oculto: o percentual lê "saldos ocultos" para o leitor de tela', () => {
    const html = render({ hidden: true })
    expect(html).toContain('saldos ocultos')
    expect(html).not.toContain('50,0%')
  })

  it('meta com 2 casas: 50% lê "50,00%", nunca "50,0%"', () => {
    const html = render()
    expect(html).toContain('50,00%')
    expect(html).not.toContain('50,0%')
  })

  it('mês corrente diz até que dia vai; o % diz de quando é o saldo', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 11, 9, 18, 0, 0))
    try {
      const withComposition: Snapshot[] = [
        { date: '2026-11-30', usd: 0, sats: 0, btcSats: 400_000, byAsset: [{ id: 'a', btcSats: 400_000 }] },
        { date: '2026-12-09', usd: 0, sats: 0, btcSats: 500_000, byAsset: [{ id: 'a', btcSats: 500_000 }] },
      ]
      const html = render({ snapshots: withComposition })
      // Dezembro varia +100.000 até o último registro, dia 9.
      expect(html).toContain('até dia 9')
      // O % é do saldo do último registro, e diz a data.
      expect(html).toContain('saldo de 9 de dez. de 2026')
      expect(html).toContain('Faltam 500.000 sats')
    } finally {
      vi.useRealTimers()
    }
  })

  it('mês sem composição diz "sem detalhe por carteira", sem inventar acúmulo', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 11, 9, 18, 0, 0))
    try {
      const withoutComposition: Snapshot[] = [
        { date: '2026-11-30', usd: 0, sats: 0, btcSats: 400_000 },
        { date: '2026-12-09', usd: 0, sats: 0, btcSats: 500_000 },
      ]
      const html = render({ snapshots: withoutComposition })
      expect(html).toContain('sem detalhe por carteira')
      expect(html).not.toContain('+100.000 sats')
    } finally {
      vi.useRealTimers()
    }
  })

  it('com Lightning, o Acúmulo diz que só conta o guardado', () => {
    expect(render({ hasLightning: true })).toContain('Acúmulo só conta o guardado. Lightning é para gastar.')
    expect(render()).not.toContain('Acúmulo só conta o guardado')
  })

  it('sem meta, o texto diz só o guardado: on-chain e L-BTC', () => {
    const html = render({ goal: undefined })
    expect(html).toContain('Só o guardado: BTC on-chain e L-BTC.')
    expect(html).not.toContain('Só bitcoin de verdade')
  })
})
