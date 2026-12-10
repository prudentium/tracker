import { describe, expect, it } from 'vitest'
import { fmtPct, fmtPctShort, parseNumber, signedUsdShort, toLocalDate } from './format'

describe('parseNumber', () => {
  it('lê pt-BR e en com milhar e decimal', () => {
    expect(parseNumber('1.234,56')).toBe(1234.56)
    expect(parseNumber('1,234.56')).toBe(1234.56)
    expect(parseNumber('1.234.567,89')).toBe(1234567.89)
    expect(parseNumber('1,234,567.89')).toBe(1234567.89)
  })

  it('um separador só é decimal', () => {
    expect(parseNumber('0,001')).toBe(0.001)
    expect(parseNumber('0.001')).toBe(0.001)
    expect(parseNumber('1234,56')).toBe(1234.56)
    expect(parseNumber('1234.56')).toBe(1234.56)
  })

  it('pontos repetidos bem formados são milhar', () => {
    expect(parseNumber('1.234.567')).toBe(1234567)
  })

  it('aceita inteiro, sinal e espaços', () => {
    expect(parseNumber(' 42 ')).toBe(42)
    expect(parseNumber('-1,5')).toBe(-1.5)
    expect(parseNumber('1 234,56')).toBe(1234.56)
  })

  it('rejeita lixo em vez de chutar', () => {
    for (const bad of ['', 'abc', '1,2,3', '1.2.3', '1..2', 'R$ 10', '1e3', '--1']) {
      expect(parseNumber(bad), bad).toBeNaN()
    }
  })
})

describe('format', () => {
  it('toLocalDate usa o dia local, não UTC', () => {
    expect(toLocalDate(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05')
  })

  it('L/P curto de lista: centavos abaixo de US$ 100, inteiro daí para cima', () => {
    // Valores inventados, só para o formato.
    expect(signedUsdShort(0.4)).toBe('+US$\u00a00,40')
    expect(signedUsdShort(-0.4)).toBe('-US$\u00a00,40')
    expect(signedUsdShort(99.99)).toBe('+US$\u00a099,99')
    expect(signedUsdShort(-99.99)).toBe('-US$\u00a099,99')
    expect(signedUsdShort(100.4)).toBe('+US$\u00a0100')
    expect(signedUsdShort(1234.56)).toBe('+US$\u00a01.235')
    expect(signedUsdShort(-1234.56)).toBe('-US$\u00a01.235')
    expect(fmtPctShort(0.1234)).toBe('+12,3%')
    expect(fmtPctShort(NaN)).toBe('—')
  })

  it('fmtPct não mostra NaN', () => {
    expect(fmtPct(NaN)).toBe('—')
    expect(fmtPct(Infinity)).toBe('—')
  })
})
