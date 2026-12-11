import { afterEach, describe, expect, it, vi } from 'vitest'
import { focusReturnTarget } from './focus'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('focusReturnTarget', () => {
  it('foca o alvo marcado e devolve true', () => {
    const el = { focus: vi.fn() }
    vi.stubGlobal(
      'document',
      { querySelector: vi.fn(() => el) },
    )
    expect(focusReturnTarget('asset-x')).toBe(true)
    expect(el.focus).toHaveBeenCalledWith({ preventScroll: true })
  })

  it('alvo ausente não faz nada e devolve false', () => {
    vi.stubGlobal('document', { querySelector: vi.fn(() => null) })
    expect(focusReturnTarget('asset-x')).toBe(false)
  })
})
