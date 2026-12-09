import { useState, type FormEvent } from 'react'
import { MIN_PASSWORD_LENGTH } from '../lib/crypto'
import Modal from './Modal'

interface Props {
  onClose: () => void
  onChangePassword: (currentPassword: string, newPassword: string) => Promise<void>
}

const input = 'h-12 rounded-xl border border-border bg-background px-4 outline-none focus:border-primary'

/** Troca a senha do cofre neste aparelho, sem apagar nem redigitar nada. */
export default function ChangePasswordDialog({ onClose, onChangePassword }: Props) {
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError('')
    if (next.length < MIN_PASSWORD_LENGTH) return setError(`Use pelo menos ${MIN_PASSWORD_LENGTH} caracteres.`)
    if (next !== confirm) return setError('As senhas novas não coincidem.')
    setBusy(true)
    try {
      await onChangePassword(current, next)
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao trocar a senha. Nada foi alterado.')
      setBusy(false)
    }
  }

  return (
    <Modal title="Trocar senha" onClose={onClose}>
      <form onSubmit={submit} className="flex flex-col gap-3">
        {/* Mesmo usuário fixo da tela de bloqueio, para o iOS atualizar a senha salva. */}
        <input type="text" name="username" autoComplete="username" value="carteira" readOnly tabIndex={-1} aria-hidden className="sr-only" />
        <label className="flex flex-col gap-1.5">
          <span className="text-sm text-muted">Senha atual</span>
          <input
            type="password"
            name="password"
            autoComplete="current-password"
            autoFocus
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
            className={input}
          />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="text-sm text-muted">Senha nova</span>
          <input
            type="password"
            name="new-password"
            autoComplete="new-password"
            value={next}
            onChange={(e) => setNext(e.target.value)}
            className={input}
          />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="text-sm text-muted">Confirmar senha nova</span>
          <input
            type="password"
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            className={input}
          />
        </label>
        <p className="text-xs leading-relaxed text-muted">
          Só este aparelho muda. Backups já baixados continuam cifrados com a senha antiga, então
          baixe um backup novo depois de trocar.
        </p>
        {error && (
          <p role="alert" className="text-sm text-loss">
            {error}
          </p>
        )}
        <button
          type="submit"
          disabled={busy || !current || !next || !confirm}
          className="h-12 rounded-xl bg-primary font-medium text-primary-foreground disabled:opacity-50"
        >
          {busy ? 'Recifrando…' : 'Trocar senha'}
        </button>
      </form>
    </Modal>
  )
}
