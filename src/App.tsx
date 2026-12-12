import { useCallback, useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import type { CryptoSession, EncryptedBlob } from './lib/crypto'
import { createQueue } from './lib/queue'
import type { VaultData } from './lib/types'
import { changeVaultPassword, encryptVault, restoreBlob, saveVault } from './lib/vault'
import { downloadFile, stamp } from './lib/export'
import Login from './components/Login'
import Dashboard from './components/Dashboard'
import SaveFailedBanner from './components/SaveFailedBanner'

export default function App() {
  const [session, setSession] = useState<CryptoSession | null>(null)
  const [data, setData] = useState<VaultData | null>(null)
  // Fila de gravação: garante que gravações cifradas ocorram em ordem.
  const saving = useRef(createQueue())
  // O refresh em curso, para o bloqueio abortá-lo (vive no Dashboard).
  const refreshAbort = useRef<AbortController | null>(null)
  // Geração de bloqueio: o restore não pode reabrir o app que bloqueou
  // no meio dele (ver restore).
  const lockEpoch = useRef(0)

  const [saveFailed, setSaveFailed] = useState(false)
  // Aviso do desbloqueio (ex.: upgrade da cifra falhou): vai para o
  // Dashboard, que já tem faixa de aviso com dispensa automática.
  const [unlockNotice, setUnlockNotice] = useState<string | null>(null)
  // Aviso dispensado: esconde o banner até a próxima falha — dispensar
  // não finge que a gravação voltou a funcionar.
  const [saveBannerDismissed, setSaveBannerDismissed] = useState(false)
  useEffect(() => {
    if (saveFailed) setSaveBannerDismissed(false)
  }, [saveFailed])
  const [covered, setCovered] = useState(false)

  // Sessão vigente para a fila: uma gravação enfileirada durante a troca de
  // senha, e executada depois dela, precisa cifrar com a chave nova, nunca
  // regravar o cofre com a senha antiga por cima.
  const sessionRef = useRef<CryptoSession | null>(null)
  const dataRef = useRef<VaultData | null>(null)
  dataRef.current = data

  const unlock = useCallback((s: CryptoSession, d: VaultData, notice?: string) => {
    sessionRef.current = s
    dataRef.current = d
    setSession(s)
    setData(d)
    setUnlockNotice(notice ?? null)
  }, [])

  const update = useCallback(
    (next: VaultData) => {
      if (!session) return
      const atCall = session
      dataRef.current = next
      setData(next)
      saving.current
        .enqueue(() => saveVault(sessionRef.current ?? atCall, next))
        .then(() => setSaveFailed(false))
        .catch(() => setSaveFailed(true))
    },
    [session],
  )

  // Entra na mesma fila das gravações: espera o que estava pendente, recifra
  // os dados mais recentes e só então as gravações seguintes continuam.
  const changePassword = useCallback((currentPassword: string, newPassword: string) => {
    return saving.current.enqueue(async () => {
      const latest = dataRef.current
      if (!latest) throw new Error('Cofre bloqueado. Nada foi alterado.')
      const next = await changeVaultPassword(currentPassword, newPassword, latest)
      sessionRef.current = next
      setSession(next)
    })
  }, [])

  /**
   * Restore entra na mesma fila das gravações: espera uma gravação pendente
   * terminar e só então substitui o blob — nem a gravação pendente reescreve
   * o cofre restaurado por cima depois, nem o restore pisa nela no meio.
   * Backup antigo é recifrado com mais iterações já na restauração.
   */
  const restore = useCallback((session: CryptoSession, data: VaultData, blob: EncryptedBlob, password: string) => {
    // Abortar já aqui: um refresh em curso não pode terminar depois do
    // restore e ressuscitar o dado antigo (o merge final também é pulado
    // quando cancelado, ver Dashboard).
    refreshAbort.current?.abort()
    return saving.current.enqueue(async () => {
      const epoch = lockEpoch.current
      const next = await restoreBlob(password, session, data, blob)
      // Bloqueou no meio do restore: não reabrir. O blob já está gravado
      // e a próxima abertura lê o cofre restaurado, com a senha do backup.
      if (lockEpoch.current !== epoch) return
      sessionRef.current = next
      dataRef.current = data
      setSession(next)
      setData(data)
    })
  }, [])

  // Espera a fila de gravação esvaziar, sem gravar nada: a cópia do atual
  // no diálogo de restore lê o blob persistido, e uma edição de segundos
  // atrás só está nele depois que a gravação pendente termina.
  const drainSave = useCallback(() => saving.current.enqueue(async () => {}), [])

  const lock = useCallback(() => {
    lockEpoch.current += 1
    // Bloquear aborta o refresh em curso: sem isso ele continuaria
    // buscando e gravaria por cima do cofre bloqueado ao terminar.
    refreshAbort.current?.abort()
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

  // Backup do que está na tela agora, direto do banner de falha: a
  // gravação falhou, então o disco tem o cofre anterior — o arquivo
  // guarda o estado atual antes que se perca. Não marca backup como
  // feito (isso gravaria, e gravar é o que está falhando).
  const backupNow = useCallback(async () => {
    const s = sessionRef.current
    const d = dataRef.current
    if (!s || !d) throw new Error('Cofre bloqueado.')
    const blob = await encryptVault(s, d)
    downloadFile(`vigia-backup-${stamp()}.json`, JSON.stringify(blob), 'application/json')
  }, [])

  if (!session || !data) return <Login onUnlock={unlock} />
  // Troca a árvore inteira, não só uma camada por cima: assim nenhuma folha
  // aberta (<dialog> fica acima de qualquer z-index) continua na tela.
  if (covered) {
    return (
      <div aria-hidden className="grid min-h-dvh place-items-center bg-background">
        <p className="text-[17px] font-semibold">Vigia</p>
      </div>
    )
  }
  return (
    <>
      <Dashboard data={data} session={session} onChange={update} onReplace={restore} onChangePassword={changePassword} onLock={lock} refreshAbort={refreshAbort} saveFailed={saveFailed} onDrainSave={drainSave} initialNotice={unlockNotice} />
      {saveFailed && !saveBannerDismissed && (
        <SaveFailedBanner onBackup={backupNow} onDismiss={() => setSaveBannerDismissed(true)} />
      )}
    </>
  )
}
