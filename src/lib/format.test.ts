import { describe, expect, it } from 'vitest'
import { HIDDEN, fmtAxisDay, fmtAxisMonth, fmtAxisWeekday, fmtDayLong, fmtDayShort, fmtPct, fmtPctShort, fmtQty, fmtQty2, fmtRange, hideValue, parseNumber, signedUsdShort, toLocalDate, toLocalStamp } from './format'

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

describe('hideValue', () => {
  it('mascara quando oculto, passa o valor quando visível', () => {
    expect(hideValue(true, '1.000 sats')).toBe(HIDDEN)
    expect(hideValue(false, '1.000 sats')).toBe('1.000 sats')
    expect(hideValue(true, '')).toBe(HIDDEN)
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

  it('eixo de gráfico em português curto, sem "de" nem dd/mm', () => {
    // 7 de dezembro de 2026 é segunda-feira.
    expect(fmtAxisWeekday(new Date(2026, 11, 7, 12).getTime())).toBe('seg 7')
    expect(fmtAxisDay(new Date(2025, 8, 10, 12).getTime())).toBe('10 set')
    expect(fmtAxisDay(new Date(2026, 11, 9, 12).getTime())).toBe('9 dez')
    expect(fmtAxisMonth(new Date(2025, 8, 10, 12).getTime())).toBe('set 25')
  })

  it('fmtPct não mostra NaN', () => {
    expect(fmtPct(NaN)).toBe('—')
    expect(fmtPct(Infinity)).toBe('—')
  })

  it('quantidade: sem casas quando dá, duas casas no dinheiro', () => {
    expect(fmtQty(350, 2)).toBe('350')
    expect(fmtQty(0.012, 8)).toBe('0,012')
    expect(fmtQty2(350)).toBe('350,00')
    expect(fmtQty2(510.5)).toBe('510,50')
  })

  it('fmtDayLong por extenso, para frases de consequência', () => {
    expect(fmtDayLong('2026-11-20')).toBe('20 de novembro de 2026')
  })

  it('fmtDayShort: dia curto com ano, o antigo fullDay dos três componentes', () => {
    expect(fmtDayShort('2026-11-20')).toBe('20 de nov. de 2026')
  })

  it('fmtRange: intervalo real, com ano curto quando cruza o ano', () => {
    expect(fmtRange('2026-11-12', '2026-12-11')).toBe('de 12 nov a 11 dez')
    expect(fmtRange('2025-12-12', '2026-01-11')).toBe('de 12 dez 25 a 11 jan 26')
  })

  it('toLocalStamp com data e hora locais, para nome de arquivo', () => {
    expect(toLocalStamp(new Date(2026, 11, 11, 18, 30))).toBe('2026-12-11-1830')
    expect(toLocalStamp(new Date(2026, 0, 5, 9, 5))).toBe('2026-01-05-0905')
  })
})
