import { describe, expect, it } from 'vitest'
import { countAt, shouldCount } from './motion'

// Números inventados.
describe('conta do total', () => {
  it('conta mudança pequena, troca mudança grande', () => {
    expect(shouldCount(1000, 1012, true)).toBe(true)
    expect(shouldCount(1000, 940, true)).toBe(true)
    expect(shouldCount(1000, 2000, true)).toBe(false) // outra carteira
    expect(shouldCount(0, 1000, true)).toBe(false) // primeira atualização
    expect(shouldCount(1000, 0, true)).toBe(false)
    expect(shouldCount(1000, 1000, true)).toBe(false)
  })

  it('movimento reduzido ou saldos ocultos desligam a conta', () => {
    expect(shouldCount(1000, 1012, false)).toBe(false)
  })

  it('começa no velho, anda mais no início e pousa no valor exato', () => {
    expect(countAt(1000, 1100, 0)).toBe(1000)
    expect(countAt(1000, 1100, 200)).toBeGreaterThan(1050) // saída rápida
    expect(countAt(1000, 1100, 400)).toBe(1100)
    expect(countAt(1000, 1100, 9999)).toBe(1100) // quadro atrasado não passa
    expect(countAt(1100, 1000, 400)).toBe(1000)
  })
})
