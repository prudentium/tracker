/**
 * Persistência do cofre: somente o blob cifrado é gravado no localStorage.
 */
import { decryptJson, encryptJson, isEncryptedBlob, type CryptoSession, type EncryptedBlob } from './crypto'
import { emptyVault, type VaultData } from './types'

const STORAGE_KEY = 'carteira.vault.v1'

export function readStoredBlob(): EncryptedBlob | null {
  const raw = localStorage.getItem(STORAGE_KEY)
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw)
    return isEncryptedBlob(parsed) ? parsed : null
  } catch {
    return null
  }
}

export const readRaw = () => localStorage.getItem(STORAGE_KEY)

/** 'corrupt' = há algo salvo que não conseguimos ler. Nunca gravar por cima. */
export function vaultState(): 'empty' | 'ok' | 'corrupt' {
  if (readRaw() === null) return 'empty'
  return readStoredBlob() ? 'ok' : 'corrupt'
}

export async function saveVault(session: CryptoSession, data: VaultData) {
  const blob = await encryptJson(session, data)
  localStorage.setItem(STORAGE_KEY, JSON.stringify(blob))
  return blob
}

export async function unlockBlob(password: string, blob: EncryptedBlob) {
  const { session, value } = await decryptJson<VaultData>(password, blob)
  return { session, data: normalize(value) }
}

export function writeBlob(blob: EncryptedBlob) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(blob))
}

export function wipeVault() {
  localStorage.removeItem(STORAGE_KEY)
}

/** Completa campos ausentes. Formato irreconhecível gera erro em vez de virar cofre vazio. */
function normalize(v: Partial<VaultData>): VaultData {
  if (!v || !Array.isArray(v.assets) || (v.version !== undefined && v.version !== 1)) {
    throw new Error('Formato de dados não reconhecido. Nada foi alterado.')
  }
  const base = emptyVault()
  return {
    ...base,
    ...v,
    version: 1,
    assets: v.assets,
    snapshots: Array.isArray(v.snapshots) ? v.snapshots : [],
    settings: { ...base.settings, ...(v.settings ?? {}) },
  }
}
