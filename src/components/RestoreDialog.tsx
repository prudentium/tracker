import { useState, type FormEvent } from 'react'
import { isEncryptedBlob, type CryptoSession, type EncryptedBlob } from '../lib/crypto'
import type { VaultData } from '../lib/types'
import { unlockBlob, upgradeVault, writeBlob } from '../lib/vault'
import Modal from './Modal'

interface Props {
  onClose: () => void
  onRestored: (s: CryptoSession, d: VaultData) => void
}

/** Restaura um backup cifrado. Exige a senha usada quando o backup foi gerado. */
export default function RestoreDialog({ onClose, onRestored }: Props) {
  const [blob, setBlob] = useState<EncryptedBlob | null>(null)
  const [fileName, setFileName] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function pick(file: File | undefined) {
    setError('')
    setBlob(null)
    if (!file) return
    setFileName(file.name)
    try {
      if (file.size > 5_000_000) throw new Error()
      const parsed = JSON.parse(await file.text())
      if (!isEncryptedBlob(parsed)) throw new Error()
      setBlob(parsed)
    } catch {
      setError('Arquivo de backup inválido.')
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!blob) return
    setBusy(true)
    setError('')
    try {
      const { session, data } = await unlockBlob(password, blob)
      if (!window.confirm('Substituir os dados atuais deste aparelho pelo backup?')) {
        setBusy(false)
        return
      }
      writeBlob(blob)
      // Backup antigo, com menos iterações, é recifrado já na restauração
      // (upgradeVault só grava depois de confirmar que o novo abre).
      onRestored(await upgradeVault(password, session, data), data)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao restaurar.')
      setBusy(false)
    }
  }

  return (
    <Modal title="Restaurar backup" dirty={!!(blob || password)} onClose={onClose}>
      <form onSubmit={submit} className="flex flex-col gap-3">
        <label className="flex flex-col gap-1.5">
          <span className="text-sm text-muted">Arquivo (.json)</span>
          <input
            type="file"
            accept="application/json,.json"
            onChange={(e) => pick(e.target.files?.[0])}
            className="text-sm file:mr-3 file:h-11 file:rounded-lg file:border-0 file:bg-surface-2 file:px-4 file:text-foreground"
          />
          {fileName && blob && <span className="text-xs text-muted">{fileName}</span>}
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="text-sm text-muted">Senha do backup</span>
          <input
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="field bg-background"
          />
        </label>
        {error && (
          <p role="alert" className="text-sm text-loss">
            {error}
          </p>
        )}
        <p className="text-xs text-muted">O restauro substitui tudo, incluindo correções de movimentos.</p>
        <button
          type="submit"
          disabled={!blob || !password || busy}
          className="h-12 rounded-xl bg-primary font-medium text-primary-foreground disabled:opacity-50"
        >
          {busy ? 'Decifrando…' : 'Restaurar'}
        </button>
      </form>
    </Modal>
  )
}
