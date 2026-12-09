import { useCallback, useEffect, useRef, useState } from 'react'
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

  // Bloqueia ao ir para segundo plano; com atraso configurável, confere o tempo ao voltar.
  const dataRef = useRef(data)
  dataRef.current = data
  const hiddenAt = useRef<number | null>(null)
  useEffect(() => {
    const onChange = () => {
      const delayMs = (dataRef.current?.settings.lockDelayMin ?? 0) * 60_000
      if (document.visibilityState === 'hidden') {
        if (delayMs === 0) lock()
        else hiddenAt.current = Date.now()
      } else if (hiddenAt.current !== null) {
        if (Date.now() - hiddenAt.current >= delayMs) lock()
        hiddenAt.current = null
      }
    }
    document.addEventListener('visibilitychange', onChange)
    return () => document.removeEventListener('visibilitychange', onChange)
  }, [lock])

  if (!session || !data) return <Login onUnlock={unlock} />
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
