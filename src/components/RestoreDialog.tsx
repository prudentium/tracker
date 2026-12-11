import { useState, type FormEvent } from 'react'
import { isEncryptedBlob, type CryptoSession, type EncryptedBlob } from '../lib/crypto'
import { downloadFile, stamp } from '../lib/export'
import type { VaultData } from '../lib/types'
import { readRaw, unlockBlob } from '../lib/vault'
import Modal from './Modal'

interface Props {
  onClose: () => void
  /**
   * Quem chama decide como persistir o restore: com o app desbloqueado
   * ele entra na fila de gravação (ver App); na tela de login, sem fila,
   * o blob é gravado direto. A folha só fecha depois que termina.
   */
  onRestored: (s: CryptoSession, d: VaultData, blob: EncryptedBlob, password: string) => Promise<void>
}

/** Restaura um backup cifrado. Exige a senha usada quando o backup foi gerado. */
export default function RestoreDialog({ onClose, onRestored }: Props) {
  const [blob, setBlob] = useState<EncryptedBlob | null>(null)
  const [fileName, setFileName] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  // Há um cofre atual neste aparelho: oferecer a cópia antes de substituir.
  const hasCurrent = readRaw() !== null

  /** Cópia exata do blob gravado, sem recifrar: o que está no aparelho. */
  function downloadCurrent() {
    const raw = readRaw()
    if (raw) downloadFile(`vigia-backup-${stamp()}.json`, raw, 'application/json')
  }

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
      await onRestored(session, data, blob, password)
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
        {hasCurrent && (
          <button
            type="button"
            onClick={downloadCurrent}
            className="h-11 rounded-xl border border-border px-4 text-sm font-medium active:bg-surface-2"
          >
            Baixar cópia do atual
          </button>
        )}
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
