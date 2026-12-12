import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import RestoreDialog, { restoreConfirmText, restoreIterationsNote } from './RestoreDialog'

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
  renderToStaticMarkup(
    <RestoreDialog onClose={() => {}} onDrainSave={async () => {}} saveFailed={false} onRestored={async () => {}} />,
  )

describe('restoreConfirmText', () => {
  it('com data e cópia: data e consequência, sem aviso de cópia', () => {
    const text = restoreConfirmText('20 de novembro de 2026', true)
    expect(text).toContain('20 de novembro de 2026')
    expect(text).toContain('O que você registrou depois de 20 de novembro de 2026 será apagado.')
    expect(text).not.toContain('não baixou')
  })

  it('com data e sem cópia: avisa que não há cópia do atual', () => {
    const text = restoreConfirmText('20 de novembro de 2026', false)
    expect(text).toContain('Você não baixou uma cópia do atual.')
    expect(text).toContain('O que você registrou depois de 20 de novembro de 2026 será apagado.')
  })

  it('sem data: consequência genérica, sem volta quando não há cópia', () => {
    expect(restoreConfirmText(undefined, true)).toContain('O que está no aparelho agora será apagado.')
    expect(restoreConfirmText(undefined, false)).toContain('sem volta')
  })
})

describe('restoreIterationsNote', () => {
  it('nada até 600 mil iterações; acima, nota com o número', () => {
    expect(restoreIterationsNote(100_000)).toBeUndefined()
    expect(restoreIterationsNote(600_000)).toBeUndefined()
    expect(restoreIterationsNote(600_001)).toContain('600.001')
    expect(restoreIterationsNote(5_000_000)).toContain('5.000.000')
    expect(restoreIterationsNote(5_000_000)).toContain('pode demorar')
  })
})

describe('RestoreDialog', () => {
  it('passo 1: só "Ver o backup" — substituir e cópia só aparecem depois de decifrar', () => {
    store.set('carteira.vault.v1', '{"salt":"x"}')
    const html = render()
    expect(html).toContain('Restaurar backup')
    expect(html).toContain('Ver o backup')
    expect(html).not.toContain('Substituir tudo pelo backup')
    expect(html).not.toContain('Baixar cópia do atual')
  })

  it('sem cofre atual, o passo 1 é o mesmo: a cópia só existe no passo 2', () => {
    const html = render()
    expect(html).toContain('Ver o backup')
    expect(html).not.toContain('Baixar cópia do atual')
  })
})
