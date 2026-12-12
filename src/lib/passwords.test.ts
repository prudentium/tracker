import { describe, expect, it } from 'vitest'
import { isCommonPassword } from './passwords'

describe('isCommonPassword', () => {
  it('recusa as conhecidas, com maiúsculas e espaços', () => {
    expect(isCommonPassword('123456')).toBe(true)
    expect(isCommonPassword('password')).toBe(true)
    expect(isCommonPassword('Senha123')).toBe(true)
    expect(isCommonPassword('  SENHA123  ')).toBe(true)
    expect(isCommonPassword('brasil')).toBe(true)
    expect(isCommonPassword('qwerty123')).toBe(true)
    expect(isCommonPassword('iloveyou')).toBe(true)
    expect(isCommonPassword('senha123456')).toBe(true)
  })

  it('aceita senha fora da lista — não é atestado de força', () => {
    expect(isCommonPassword('senha de teste longa')).toBe(false)
    expect(isCommonPassword('x9f2!qwerty-unica')).toBe(false)
    expect(isCommonPassword('')).toBe(false)
    expect(isCommonPassword('   ')).toBe(false)
  })
})
