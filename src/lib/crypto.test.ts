import { describe, expect, it } from 'vitest'
import { createSession, decryptJson, encryptJson, isEncryptedBlob, MAX_PBKDF2_ITERATIONS, PBKDF2_ITERATIONS } from './crypto'

describe('crypto', () => {
  it('faz ida e volta e rejeita senha errada', async () => {
    const session = await createSession('senha de teste longa')
    const value = { version: 1, assets: [{ label: 'teste', quantity: 0.001 }], nota: 'çãé' }
    const blob = await encryptJson(session, value)

    expect(blob.iterations).toBe(PBKDF2_ITERATIONS)
    expect(isEncryptedBlob(blob)).toBe(true)
    expect(blob.data).not.toContain('teste')

    const opened = await decryptJson<typeof value>('senha de teste longa', blob)
    expect(opened.value).toEqual(value)
    expect(opened.session.iterations).toBe(PBKDF2_ITERATIONS)

    await expect(decryptJson('senha errada longa', blob)).rejects.toThrow('Senha incorreta')
  }, 30_000)

  it('usa IV novo a cada gravação', async () => {
    const session = await createSession('outra senha de teste')
    const a = await encryptJson(session, { n: 1 })
    const b = await encryptJson(session, { n: 1 })
    expect(a.iv).not.toBe(b.iv)
    expect(a.data).not.toBe(b.data)
    expect(a.salt).toBe(b.salt)
  }, 30_000)

  it('rejeita blob adulterado', async () => {
    const session = await createSession('senha de teste longa')
    const blob = await encryptJson(session, { n: 1 })
    const tampered = { ...blob, data: (blob.data[0] === 'A' ? 'B' : 'A') + blob.data.slice(1) }
    await expect(decryptJson('senha de teste longa', tampered)).rejects.toThrow()
  }, 30_000)

  it('isEncryptedBlob rejeita formatos errados', () => {
    expect(isEncryptedBlob(null)).toBe(false)
    expect(isEncryptedBlob({})).toBe(false)
    expect(
      isEncryptedBlob({ app: 'outro', v: 1, salt: 'a', iv: 'b', data: 'c', iterations: 600_000 }),
    ).toBe(false)
    expect(
      isEncryptedBlob({ app: 'carteira', v: 1, salt: 'a', iv: 'b', data: 'c', iterations: 1000 }),
    ).toBe(false)
  })
  it('isEncryptedBlob tem teto de iterações e tamanhos exatos', async () => {
    const blob = await encryptJson(await createSession('senha de teste longa'), { n: 1 })
    expect(isEncryptedBlob({ ...blob, iterations: 100_000 })).toBe(true)
    expect(isEncryptedBlob({ ...blob, iterations: MAX_PBKDF2_ITERATIONS })).toBe(true)
    expect(isEncryptedBlob({ ...blob, iterations: MAX_PBKDF2_ITERATIONS + 1 })).toBe(false)
    expect(isEncryptedBlob({ ...blob, iterations: 1e12 })).toBe(false)
    expect(isEncryptedBlob({ ...blob, salt: blob.iv })).toBe(false)
    expect(isEncryptedBlob({ ...blob, iv: blob.salt })).toBe(false)
    expect(isEncryptedBlob({ ...blob, data: 'não é base64!' })).toBe(false)
    expect(isEncryptedBlob({ ...blob, kdf: 'outro' })).toBe(false)
  }, 30_000)
})
