import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import Login from './Login'

const store = new Map<string, string>()
beforeEach(() => {
  store.clear()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
    removeItem: (k: string) => store.delete(k),
  })
})

/** Blob válido na forma (salt 16, IV 12, dados > 16), sem precisar decifrar. */
function fakeBlob(): string {
  const b64 = (n: number) => btoa('\0'.repeat(n))
  return JSON.stringify({
    app: 'carteira',
    v: 1,
    kdf: 'PBKDF2-SHA256',
    iterations: 600_000,
    cipher: 'AES-256-GCM',
    salt: b64(16),
    iv: b64(12),
    data: b64(17),
  })
}

const render = () => renderToStaticMarkup(<Login onUnlock={() => {}} />)

describe('Login', () => {
  it('criar cofre: hint do mínimo de 12 caracteres visível antes do erro', () => {
    const html = render()
    expect(html).toContain('Criar cofre')
    expect(html).toContain('Use pelo menos 12 caracteres')
    expect(html).toContain('Senhas muito comuns não são aceitas')
  })

  it('desbloquear: sem hint de criação', () => {
    store.set('carteira.vault.v1', fakeBlob())
    const html = render()
    expect(html).toContain('Desbloquear')
    expect(html).not.toContain('Use pelo menos 12 caracteres')
  })
})
