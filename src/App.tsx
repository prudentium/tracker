import { useCallback, useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import type { CryptoSession } from './lib/crypto'
import type { VaultData } from './lib/types'
import { saveVault } from './lib/vault'
import Login from './components/Login'
import Dashboard from './components/Dashboard'

export default function App() {
  const [session, setSession] = useState<CryptoSession | null>(null)
  const [data, setData] = useState<VaultData | null>(null)
  // Fila de gravação: garante que gravações cifradas ocorram em ordem.
  const saving = useRef<Promise<unknown>>(Promise.resolve())

  const [saveFailed, setSaveFailed] = useState(false)
  const [covered, setCovered] = useState(false)

  const unlock = useCallback((s: CryptoSession, d: VaultData) => {
    setSession(s)
    setData(d)
  }, [])

  const update = useCallback(
    (next: VaultData) => {
      if (!session) return
      setData(next)
      saving.current = saving.current
        .then(() => saveVault(session, next))
        .then(() => setSaveFailed(false))
        .catch(() => setSaveFailed(true))
    },
    [session],
  )

  const lock = useCallback(() => {
    setSession(null)
    setData(null)
  }, [])

  // Ao ir para segundo plano, cobre a tela sempre (a foto do alternador de
  // apps do iOS não mostra saldos, mesmo com atraso de bloqueio) e bloqueia;
  // com atraso configurável, confere o tempo ao voltar.
  const dataRef = useRef(data)
  dataRef.current = data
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
      <Dashboard data={data} session={session} onChange={update} onReplace={unlock} onLock={lock} />
      {saveFailed && (
        <p role="alert" className="fixed inset-x-4 bottom-[max(1rem,env(safe-area-inset-bottom))] z-30 rounded-xl bg-loss p-3 text-sm text-white">
          Não foi possível salvar neste aparelho. Baixe um backup cifrado agora.
        </p>
      )}
    </>
  )
}
