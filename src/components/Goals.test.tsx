import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import Goals, { goalEditText } from './Goals'

// Tudo inventado: nenhuma meta ou registro de ninguém.
const render = (over: {
  goal?: number
  hidden?: boolean
  initialEditing?: boolean
  initialConfirmDelete?: boolean
} = {}) =>
  renderToStaticMarkup(
    <Goals
      btcSats={500_000}
      goal={over.goal ?? 1_000_000}
      snapshots={[]}
      hidden={over.hidden ?? false}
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
})
