import { useCallback, useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import type { CryptoSession } from './lib/crypto'
import type { VaultData } from './lib/types'
import { changeVaultPassword, saveVault } from './lib/vault'
import Login from './components/Login'
import Dashboard from './components/Dashboard'

export default function App() {
  const [session, setSession] = useState<CryptoSession | null>(null)
  const [data, setData] = useState<VaultData | null>(null)
  // Fila de gravação: garante que gravações cifradas ocorram em ordem.
  const saving = useRef<Promise<unknown>>(Promise.resolve())

  const [saveFailed, setSaveFailed] = useState(false)
  const [covered, setCovered] = useState(false)

  // Sessão vigente para a fila: uma gravação enfileirada durante a troca de
  // senha, e executada depois dela, precisa cifrar com a chave nova, nunca
  // regravar o cofre com a senha antiga por cima.
  const sessionRef = useRef<CryptoSession | null>(null)
  const dataRef = useRef<VaultData | null>(null)
  dataRef.current = data

  const unlock = useCallback((s: CryptoSession, d: VaultData) => {
    sessionRef.current = s
    dataRef.current = d
    setSession(s)
    setData(d)
  }, [])

  const update = useCallback(
    (next: VaultData) => {
      if (!session) return
      const atCall = session
      dataRef.current = next
      setData(next)
      saving.current = saving.current
        .then(() => saveVault(sessionRef.current ?? atCall, next))
        .then(() => setSaveFailed(false))
        .catch(() => setSaveFailed(true))
    },
    [session],
  )

  // Entra na mesma fila das gravações: espera o que estava pendente, recifra
  // os dados mais recentes e só então as gravações seguintes continuam.
  const changePassword = useCallback((currentPassword: string, newPassword: string) => {
    const op = saving.current.then(async () => {
      const latest = dataRef.current
      if (!latest) throw new Error('Cofre bloqueado. Nada foi alterado.')
      const next = await changeVaultPassword(currentPassword, newPassword, latest)
      sessionRef.current = next
      setSession(next)
    })
    saving.current = op.catch(() => {})
    return op
  }, [])

  const lock = useCallback(() => {
    sessionRef.current = null
    dataRef.current = null
    setSession(null)
    setData(null)
  }, [])

  // Ao ir para segundo plano, cobre a tela sempre (a foto do alternador de
  // apps do iOS não mostra saldos, mesmo com atraso de bloqueio) e bloqueia;
  // com atraso configurável, confere o tempo ao voltar.
  const hiddenAt = useRef<number | null>(null)
  useEffect(() => {
    const delayMs = () => (dataRef.current?.settings.lockDelayMin ?? 0) * 60_000
    const hide = () => {
      // flushSync para a capa entrar antes de o sistema fotografar a tela.
      flushSync(() => setCovered(true))
      if (delayMs() === 0) lock()
      else if (hiddenAt.current === null) hiddenAt.current = Date.now()
    }
    const show = () => {
      if (hiddenAt.current !== null) {
        if (Date.now() - hiddenAt.current >= delayMs()) lock()
        hiddenAt.current = null
      }
      setCovered(false)
    }
    const onChange = () => (document.visibilityState === 'hidden' ? hide() : show())
    document.addEventListener('visibilitychange', onChange)
    window.addEventListener('pagehide', hide)
    window.addEventListener('pageshow', show)
    return () => {
      document.removeEventListener('visibilitychange', onChange)
      window.removeEventListener('pagehide', hide)
      window.removeEventListener('pageshow', show)
    }
  }, [lock])

  if (!session || !data) return <Login onUnlock={unlock} />
  // Troca a árvore inteira, não só uma camada por cima: assim nenhuma folha
  // aberta (<dialog> fica acima de qualquer z-index) continua na tela.
  if (covered) {
    return (
      <div aria-hidden className="grid min-h-dvh place-items-center bg-background">
        <p className="text-[17px] font-semibold">Carteira</p>
      </div>
    )
  }
  return (
    <>
      <Dashboard data={data} session={session} onChange={update} onReplace={unlock} onChangePassword={changePassword} onLock={lock} />
      {saveFailed && (
        <p role="alert" className="fixed inset-x-4 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-30 rounded-xl bg-loss p-3 text-sm text-white">
          Não foi possível salvar neste aparelho. Baixe um backup cifrado agora.
        </p>
      )}
    </>
  )
}
