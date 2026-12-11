import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import RestoreDialog from './RestoreDialog'

const store = new Map<string, string>()
beforeEach(() => {
  store.clear()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
    removeItem: (k: string) => store.delete(k),
  })
})

const render = () =>
  renderToStaticMarkup(<RestoreDialog onClose={() => {}} onRestored={async () => {}} />)

describe('RestoreDialog', () => {
  it('com cofre atual, oferece baixar a cópia antes de substituir', () => {
    store.set('carteira.vault.v1', '{"salt":"x"}')
    const html = render()
    expect(html).toContain('Baixar cópia do atual')
    expect(html).toContain('O restauro substitui tudo')
  })

  it('sem cofre atual, não há cópia para baixar', () => {
    const html = render()
    expect(html).not.toContain('Baixar cópia do atual')
  })
})
