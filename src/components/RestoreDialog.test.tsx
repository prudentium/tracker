import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import RestoreDialog, { manualBalanceRows, restoreConfirmText, restoreIterationsNote } from './RestoreDialog'
import type { Asset } from '../lib/types'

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

describe('manualBalanceRows', () => {
  const a = (partial: Partial<Asset>): Asset => ({ id: 'x', kind: 'lightning', label: 'Lightning', quantity: 0, ...partial })

  it('casa por id, marca o que mudou e deixa automático fora', () => {
    const backup = [
      a({ id: 'ln', quantity: 0.0005 }),
      a({ id: 'lb', kind: 'lbtc', label: 'L-BTC', quantity: 0.001 }),
      a({ id: 'on', kind: 'btc-onchain', label: 'BlueWallet', quantity: 0.01 }),
    ]
    const current = [a({ id: 'ln', quantity: 0.00012 }), a({ id: 'lb', kind: 'lbtc', label: 'L-BTC', quantity: 0.001 })]
    const rows = manualBalanceRows(backup, current)
    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatchObject({ label: 'Lightning', backup: 0.0005, current: 0.00012, unit: 'sats', changed: true })
    expect(rows[1]).toMatchObject({ label: 'L-BTC', changed: false })
  })

  it('ativo só de um lado aparece com o outro lado ausente; DePix na unidade dele', () => {
    const rows = manualBalanceRows(
      [a({ id: 'dp', kind: 'depix', label: 'DePix', quantity: 510 })],
      [a({ id: 'ln', quantity: 0.0002 })],
    )
    expect(rows[0]).toMatchObject({ label: 'DePix', backup: 510, unit: 'DePix', changed: true })
    expect(rows[0].current).toBeUndefined()
    expect(rows[1]).toMatchObject({ label: 'Lightning', current: 0.0002 })
    expect(rows[1].backup).toBeUndefined()
  })

  it('sem cofre atual aberto, só o lado do backup', () => {
    const rows = manualBalanceRows([a({ id: 'ln', quantity: 0.0005 })])
    expect(rows).toHaveLength(1)
    expect(rows[0].current).toBeUndefined()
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
