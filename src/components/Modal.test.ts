import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import Modal, { sheetOffset, shouldDismiss } from './Modal'

describe('gesto da folha', () => {
  it('acompanha o dedo para baixo e quase não sobe além do topo', () => {
    expect(sheetOffset(120, false)).toBe(120)
    expect(sheetOffset(-40, false)).toBe(-4)
    expect(sheetOffset(-400, false)).toBe(-8)
  })

  it('com alteração não salva, resiste em vez de acompanhar', () => {
    expect(sheetOffset(200, true)).toBe(70)
  })

  it('fecha por distância ou por arremesso, não por deslize curto', () => {
    expect(shouldDismiss(170, 0, 800)).toBe(true)
    expect(shouldDismiss(110, 0, 400)).toBe(true) // um quarto de folha curta
    expect(shouldDismiss(60, 0.9, 800)).toBe(true)
    expect(shouldDismiss(60, 0.1, 800)).toBe(false)
    expect(shouldDismiss(10, 2, 800)).toBe(false)
    expect(shouldDismiss(-50, 1, 800)).toBe(false)
  })
})

describe('folha travada', () => {
  const render = (locked: boolean) =>
    renderToStaticMarkup(
      // Filhos como argumento, não como prop: o lint (noChildrenProp) barra
      // `children:` no objeto de props.
      createElement(
        Modal,
        {
          title: 'Teste',
          locked,
          onClose: () => {},
        },
        createElement('p', null, 'conteúdo'),
      ),
    )

  it('travada, o botão X sai desabilitado; destravada, não', () => {
    expect(render(true)).toContain('disabled=""')
    expect(render(false)).not.toContain('disabled=""')
  })
})
