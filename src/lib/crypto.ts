/**
 * Criptografia local: AES-256-GCM com chave derivada via PBKDF2-SHA256 (100.000 iterações).
 * Usa apenas a Web Crypto API nativa. A senha nunca é armazenada — somente o
 * salt, o IV e o texto cifrado. A chave derivada é não-exportável e vive só na memória.
 */

export const PBKDF2_ITERATIONS = 100_000

export interface EncryptedBlob {
  app: 'carteira'
  v: 1
  kdf: 'PBKDF2-SHA256'
  iterations: number
  cipher: 'AES-256-GCM'
  salt: string
  iv: string
  data: string
}

export interface CryptoSession {
  key: CryptoKey
  salt: Uint8Array<ArrayBuffer>
  iterations: number
}

const enc = new TextEncoder()
const dec = new TextDecoder()

const toB64 = (bytes: Uint8Array) => {
  let s = ''
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i])
  return btoa(s)
}

const fromB64 = (b64: string) => {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

const randomBytes = (n: number) => crypto.getRandomValues(new Uint8Array(n))

async function deriveKey(password: string, salt: Uint8Array<ArrayBuffer>, iterations: number) {
  const material = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, [
    'deriveKey',
  ])
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}

/** Cria uma nova sessão (novo salt) a partir de uma senha. */
export async function createSession(password: string): Promise<CryptoSession> {
  const salt = randomBytes(16)
  return { key: await deriveKey(password, salt, PBKDF2_ITERATIONS), salt, iterations: PBKDF2_ITERATIONS }
}

/** Cifra um objeto JSON. Cada gravação usa um IV aleatório novo (obrigatório no GCM). */
export async function encryptJson(session: CryptoSession, value: unknown): Promise<EncryptedBlob> {
  const iv = randomBytes(12)
  const ct = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    session.key,
    enc.encode(JSON.stringify(value)),
  )
  return {
    app: 'carteira',
    v: 1,
    kdf: 'PBKDF2-SHA256',
    iterations: session.iterations,
    cipher: 'AES-256-GCM',
    salt: toB64(session.salt),
    iv: toB64(iv),
    data: toB64(new Uint8Array(ct)),
  }
}

/**
 * Decifra um blob com a senha. Lança erro se a senha estiver errada
 * (o GCM falha na verificação da tag de autenticação).
 */
export async function decryptJson<T>(
  password: string,
  blob: EncryptedBlob,
): Promise<{ session: CryptoSession; value: T }> {
  const salt = fromB64(blob.salt)
  const key = await deriveKey(password, salt, blob.iterations)
  let plain: ArrayBuffer
  try {
    plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(blob.iv) }, key, fromB64(blob.data))
  } catch {
    throw new Error('Senha incorreta ou arquivo corrompido.')
  }
  return { session: { key, salt, iterations: blob.iterations }, value: JSON.parse(dec.decode(plain)) as T }
}

export function isEncryptedBlob(x: unknown): x is EncryptedBlob {
  const b = x as EncryptedBlob
  return (
    !!b &&
    b.app === 'carteira' &&
    b.v === 1 &&
    typeof b.salt === 'string' &&
    typeof b.iv === 'string' &&
    typeof b.data === 'string' &&
    Number.isInteger(b.iterations) &&
    b.iterations >= 100_000
  )
}
