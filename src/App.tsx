import { useCallback, useRef, useState } from 'react'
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

  const unlock = useCallback((s: CryptoSession, d: VaultData) => {
    setSession(s)
    setData(d)
  }, [])

  const update = useCallback(
    (next: VaultData) => {
      if (!session) return
      setData(next)
      saving.current = saving.current.then(() => saveVault(session, next)).catch(() => {})
    },
    [session],
  )

  const lock = useCallback(() => {
    setSession(null)
    setData(null)
  }, [])

  if (!session || !data) return <Login onUnlock={unlock} />
  return <Dashboard data={data} session={session} onChange={update} onReplace={unlock} onLock={lock} />
}
