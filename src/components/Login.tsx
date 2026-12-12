import { useState, type FormEvent } from 'react'
import { LoaderCircle, Lock, Upload } from 'lucide-react'
import { MIN_PASSWORD_LENGTH, createSession, type CryptoSession } from '../lib/crypto'
import { emptyVault, type VaultData } from '../lib/types'
import { downloadFile, stamp } from '../lib/export'
import { isCommonPassword } from '../lib/passwords'
import { readRaw, readStoredBlob, restoreBlob, saveVault, unlockBlob, upgradeVault, vaultState, wipeVault } from '../lib/vault'
import RestoreDialog from './RestoreDialog'

interface Props {
  onUnlock: (s: CryptoSession, d: VaultData, notice?: string) => void
}

export default function Login({ onUnlock }: Props) {
  const [state, setState] = useState(vaultState)
  const exists = state !== 'empty'
  const corrupt = state === 'corrupt'
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [restoring, setRestoring] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError('')
    if (!exists) {
      if (password.length < MIN_PASSWORD_LENGTH) return setError(`Use pelo menos ${MIN_PASSWORD_LENGTH} caracteres.`)
      if (isCommonPassword(password)) return setError('Senha muito comum. Escolha outra senha.')
      if (password !== confirm) return setError('As senhas não coincidem.')
    }
    setBusy(true)
    try {
      if (exists) {
        const blob = readStoredBlob()
        if (!blob) throw new Error('Cofre não encontrado.')
        const { session, data } = await unlockBlob(password, blob)
        // Upgrade falhou: o cofre abre do mesmo jeito, mas o usuário
        // precisa saber que a proteção não foi reforçada.
        const upgraded = await upgradeVault(password, session, data)
        onUnlock(
          upgraded.session,
          data,
          upgraded.status === 'failed'
            ? 'Não foi possível atualizar a proteção do cofre. Ele continua abrindo com a senha atual.'
            : undefined,
        )
      } else {
        if (vaultState() !== 'empty') throw new Error('Já existem dados neste aparelho. Recarregue o app.')
        const session = await createSession(password)
        const data = emptyVault()
        await saveVault(session, data)
        onUnlock(session, data)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro inesperado.')
      setBusy(false)
    }
  }

  function reset() {
    if (!confirm_('Apagar todos os dados deste aparelho? Isso não pode ser desfeito.')) return
    wipeVault()
    setState('empty')
    setPassword('')
    setError('')
  }

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-sm flex-col justify-center gap-8 px-6 py-12">
      <header className="flex flex-col items-center gap-3 text-center">
        <img src="./icons/icon-192.png" alt="" className="size-16 rounded-2xl" />
        <h1 className="text-2xl font-semibold">Vigia</h1>
        <p className="text-sm leading-relaxed text-muted text-pretty">
          {corrupt
            ? 'Há dados salvos neste aparelho que não foi possível ler. Nada foi alterado. Exporte o conteúdo antes de qualquer outra ação.'
            : exists
            ? 'Digite sua senha para desbloquear.'
            : 'Crie uma senha. Ela cifra seus dados neste aparelho e nunca é salva. Se esquecer, os dados serão perdidos.'}
        </p>
      </header>

      {corrupt ? (
        <button
          type="button"
          onClick={() => downloadFile(`vigia-bruto-${stamp()}.json`, readRaw() ?? '', 'application/json')}
          className="h-12 rounded-xl bg-primary font-medium text-primary-foreground"
        >
          Exportar conteúdo bruto
        </button>
      ) : (
      <form onSubmit={submit} className="flex flex-col gap-3">
        {/* Campo de usuário fixo: permite ao iOS salvar e preencher a senha com Face ID. */}
        <input type="text" name="username" autoComplete="username" value="carteira" readOnly tabIndex={-1} aria-hidden className="sr-only" />
        <label className="flex flex-col gap-1.5">
          <span className="text-sm text-muted">Senha</span>
          <input
            type="password"
            name="password"
            autoComplete={exists ? 'current-password' : 'new-password'}
            autoFocus
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="field bg-surface"
          />
        </label>
        {!exists && (
          <>
            <label className="flex flex-col gap-1.5">
              <span className="text-sm text-muted">Confirmar senha</span>
              <input
                type="password"
                autoComplete="new-password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                className="field bg-surface"
              />
            </label>
            <p className="text-xs leading-relaxed text-muted">
              Use pelo menos 12 caracteres. Senhas muito comuns não são aceitas.
            </p>
          </>
        )}
        {error && (
          <p role="alert" className="text-sm text-loss">
            {error}
          </p>
        )}
        <button
          type="submit"
          disabled={busy || !password}
          className="mt-2 flex h-12 items-center justify-center gap-2 rounded-xl bg-primary font-medium text-primary-foreground disabled:opacity-50"
        >
          {busy ? <LoaderCircle className="size-4 motion-safe:animate-spin" aria-hidden /> : <Lock className="size-4" aria-hidden />}
          {busy ? 'Processando…' : exists ? 'Desbloquear' : 'Criar cofre'}
        </button>
      </form>
      )}

      <div className="flex flex-col items-center gap-2">
        <button
          type="button"
          onClick={() => setRestoring(true)}
          className="flex h-11 items-center gap-2 px-3 text-sm text-muted"
        >
          <Upload className="size-4" aria-hidden />
          Restaurar backup
        </button>
        {exists && (
          <button type="button" onClick={reset} className="h-11 px-3 text-sm text-loss/80">
            {corrupt ? 'Apagar dados ilegíveis' : 'Esqueci a senha (apagar dados)'}
          </button>
        )}
      </div>

      {restoring && (
        <RestoreDialog
          onClose={() => setRestoring(false)}
          // Sem fila aqui: na tela de login não há gravação pendente nem
          // edição em memória para drenar; a cópia do atual (se houver
          // um cofre neste aparelho) é o blob persistido tal qual.
          onDrainSave={async () => {}}
          saveFailed={false}
          onRestored={async (s, d, blob, password) => {
            // Sem sessão nem fila aqui: o blob é gravado direto, e um
            // backup antigo é recifrado com mais iterações já na
            // restauração (restoreBlob só grava depois de confirmar
            // que o novo abre).
            onUnlock(await restoreBlob(password, s, d, blob), d)
            setRestoring(false)
          }}
        />
      )}
    </main>
  )
}

const confirm_ = (msg: string) => window.confirm(msg)
