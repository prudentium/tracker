import { useEffect, useRef, useState, type FormEvent } from 'react'
import { PBKDF2_ITERATIONS, isEncryptedBlob, type CryptoSession, type EncryptedBlob } from '../lib/crypto'
import { downloadFile, stamp } from '../lib/export'
import { fmtDayLong, fmtQty2, fmtSats, HIDDEN, HIDDEN_LABEL } from '../lib/format'
import { KIND_INFO } from '../lib/portfolio'
import type { Asset, VaultData } from '../lib/types'
import { latestActivityDay, readRaw, unlockBlob } from '../lib/vault'
import Modal from './Modal'

/**
 * Texto do confirm final, com data e consequência. `hasCopy` é true
 * quando a cópia do atual foi baixada — ou quando não há cofre atual
 * para copiar (nada a perder).
 */
export function restoreConfirmText(day: string | undefined, hasCopy: boolean): string {
  if (!day) {
    return hasCopy
      ? 'Substituir os dados atuais deste aparelho pelo backup? O que está no aparelho agora será apagado.'
      : 'Você não baixou uma cópia do atual. Substituir os dados atuais deste aparelho pelo backup? O que está no aparelho agora será apagado sem volta.'
  }
  const consequence = `O que você registrou depois de ${day} será apagado.`
  return hasCopy
    ? `Substituir os dados atuais pelo backup de ${day}? ${consequence}`
    : `Você não baixou uma cópia do atual. ${consequence} Substituir os dados atuais pelo backup de ${day}?`
}

/**
 * Nota de iterações do backup, só quando decifrar pode demorar: acima
 * do padrão atual (600 mil). O PBKDF2 não dá progresso nem cancela de
 * verdade — o Cancelar descarta o resultado quando ele chegar, e os
 * segundos na tela são tempo decorrido, não barra de progresso.
 */
export function restoreIterationsNote(iterations: number): string | undefined {
  if (!Number.isFinite(iterations) || iterations <= PBKDF2_ITERATIONS) return undefined
  return `Este backup usa ${iterations.toLocaleString('pt-BR')} iterações de senha — decifrar pode demorar alguns segundos.`
}

export interface ManualBalanceRow {
  id: string
  label: string
  /** Quantidade no backup; ausente = o ativo não existe no backup. */
  backup?: number
  /** Quantidade hoje; ausente = sem cofre atual aberto, ou ativo novo no backup. */
  current?: number
  /** Unidade da língua da tela: sats para BTC manual, DePix para DePix. */
  unit: 'sats' | 'DePix'
  changed: boolean
}

/**
 * Saldos manuais do backup contra os de hoje, casados por id. Saldo
 * manual nenhum refresh corrige: restaurar um backup antigo ressuscita
 * saldo já gasto, e a lista é o que deixa isso visível antes de
 * substituir. Automático fica fora — o refresh o reconfere sozinho.
 */
export function manualBalanceRows(backup: Asset[], current?: Asset[]): ManualBalanceRow[] {
  const manual = (a: Asset) => !KIND_INFO[a.kind].auto
  const row = (a: Asset, b?: number, c?: number): ManualBalanceRow => ({
    id: a.id,
    label: a.label,
    backup: b,
    current: c,
    unit: KIND_INFO[a.kind].btcBased ? 'sats' : 'DePix',
    changed: b !== c,
  })
  const rows = backup.filter(manual).map((a) => row(a, a.quantity, current?.find((x) => x.id === a.id)?.quantity))
  for (const a of (current ?? []).filter(manual)) {
    if (!backup.some((x) => x.id === a.id)) rows.push(row(a, undefined, a.quantity))
  }
  return rows
}

const fmtManual = (r: ManualBalanceRow, qty: number | undefined) =>
  qty === undefined ? '—' : r.unit === 'sats' ? fmtSats(qty * 1e8) : `${fmtQty2(qty)} DePix`

interface Props {
  onClose: () => void
  /** Cofre atual aberto, para comparar os saldos manuais; ausente na tela de login. */
  current?: VaultData
  /** Saldos ocultos: a lista mostra os nomes, nunca os valores. */
  hidden?: boolean
  /** Espera a fila de gravação esvaziar, sem gravar nada. */
  onDrainSave: () => Promise<void>
  /** Uma gravação falhou: a cópia do atual é do último estado salvo. */
  saveFailed: boolean
  /**
   * Quem chama decide como persistir o restore: com o app desbloqueado
   * ele entra na fila de gravação (ver App); na tela de login, sem fila,
   * o blob é gravado direto. A folha só fecha depois que termina.
   */
  onRestored: (s: CryptoSession, d: VaultData, blob: EncryptedBlob, password: string) => Promise<void>
}

/**
 * Restaura um backup cifrado. Exige a senha usada quando o backup foi gerado.
 * Dois passos: decifrar e mostrar o resumo, depois substituir — a decisão
 * é tomada com data, consequência e cópia do atual na tela.
 */
export default function RestoreDialog({ onClose, current, hidden = false, onDrainSave, saveFailed, onRestored }: Props) {
  const [blob, setBlob] = useState<EncryptedBlob | null>(null)
  const [fileName, setFileName] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [decrypted, setDecrypted] = useState<{ session: CryptoSession; data: VaultData } | null>(null)
  const [copied, setCopied] = useState(false)
  const [copying, setCopying] = useState(false)
  // Decifrar é o passo caro (até 5M de iterações): segundos decorridos
  // e Cancelar. O PBKDF2 não aborta — o resultado é descartado quando
  // chegar, e a folha volta a fechar (o Modal trava enquanto `busy`).
  const [elapsed, setElapsed] = useState(0)
  const genRef = useRef(0)
  useEffect(() => {
    if (!busy || decrypted) return
    setElapsed(0)
    const id = window.setInterval(() => setElapsed((s) => s + 1), 1000)
    return () => window.clearInterval(id)
  }, [busy, decrypted])
  // Há um cofre atual neste aparelho: oferecer a cópia antes de substituir.
  const hasCurrent = readRaw() !== null
  const day = decrypted ? latestActivityDay(decrypted.data) : undefined
  const dayLong = day ? fmtDayLong(day) : undefined
  const iterationsNote = blob ? restoreIterationsNote(blob.iterations) : undefined

  /** Trocar de arquivo ou senha invalida o resumo decifrado. */
  function resetDecrypted() {
    setDecrypted(null)
    setCopied(false)
  }

  /** Cópia exata do blob gravado, sem recifrar: o que está no aparelho. */
  async function downloadCurrent() {
    if (copying) return
    setCopying(true)
    try {
      // A cópia lê o blob persistido: esperar uma gravação pendente
      // terminar, senão ela não contém a edição de segundos atrás.
      await onDrainSave()
      const raw = readRaw()
      if (!raw) return
      downloadFile(`vigia-copia-atual-${stamp()}.json`, raw, 'application/json')
      setCopied(true)
    } finally {
      setCopying(false)
    }
  }

  async function pick(file: File | undefined) {
    setError('')
    setBlob(null)
    resetDecrypted()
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

  /** Passo 1: decifrar e mostrar o resumo. Nada é substituído aqui. */
  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!blob || decrypted) return
    setBusy(true)
    setError('')
    const gen = genRef.current
    try {
      const out = await unlockBlob(password, blob)
      if (genRef.current !== gen) return // cancelado: descarta o resultado
      setDecrypted(out)
    } catch (err) {
      if (genRef.current !== gen) return
      setError(err instanceof Error ? err.message : 'Falha ao restaurar.')
    } finally {
      if (genRef.current === gen) setBusy(false)
    }
  }

  /** Descarta o resultado da decifragem em curso; a folha volta a fechar. */
  function cancelDecrypt() {
    genRef.current += 1
    setBusy(false)
    setElapsed(0)
  }

  /** Passo 2: confirmar com data e consequência, depois substituir. */
  async function confirmRestore() {
    if (!decrypted || !blob) return
    if (!window.confirm(restoreConfirmText(dayLong, copied || !hasCurrent))) return
    setBusy(true)
    setError('')
    try {
      await onRestored(decrypted.session, decrypted.data, blob, password)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao restaurar.')
      setBusy(false)
    }
  }

  const assets = decrypted?.data.assets.length ?? 0
  const manualRows = decrypted ? manualBalanceRows(decrypted.data.assets, current?.assets) : []

  return (
    <Modal title="Restaurar backup" dirty={!!(blob || password)} locked={busy} onClose={onClose}>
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
            onChange={(e) => {
              setPassword(e.target.value)
              resetDecrypted()
            }}
            className="field bg-background"
          />
        </label>
        {error && (
          <p role="alert" className="text-sm text-loss">
            {error}
          </p>
        )}
        {iterationsNote && !decrypted && <p className="text-xs leading-relaxed text-muted">{iterationsNote}</p>}
        {!decrypted && (
          <button
            type="submit"
            disabled={!blob || !password || busy}
            className="h-12 rounded-xl bg-primary font-medium text-primary-foreground disabled:opacity-50"
          >
            {busy ? 'Decifrando…' : 'Ver o backup'}
          </button>
        )}
        {busy && !decrypted && (
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm text-muted">{elapsed > 0 ? `Decifrando há ${elapsed} s…` : 'Decifrando…'}</p>
            <button type="button" onClick={cancelDecrypt} className="h-11 px-4 text-sm font-medium">
              Cancelar
            </button>
          </div>
        )}
        {decrypted && (
          <>
            {day ? (
              <>
                <p className="text-sm">
                  Este backup é de {dayLong}. Tem {assets} {assets === 1 ? 'ativo' : 'ativos'}. O último registro dentro dele é de {dayLong}.
                </p>
                <p className="text-sm">O que você registrou depois de {dayLong} será apagado.</p>
              </>
            ) : (
              <p className="text-sm">Este backup não tem registros.</p>
            )}
            <p className="text-sm">
              O restauro substitui tudo o que está no aparelho agora pelo conteúdo do backup{dayLong ? ` de ${dayLong}` : ''}.
            </p>
            <p className="text-sm">Depois do restauro, a senha passa a ser a do backup.</p>
            {manualRows.length > 0 && (
              <div className="flex flex-col gap-1.5 rounded-xl bg-surface-2 p-3">
                <p className="text-sm font-medium">Saldos manuais: backup × hoje</p>
                <p className="text-xs leading-relaxed text-muted">
                  Saldo manual nenhum refresh corrige. Confira se algum saldo já gasto está voltando com o backup.
                </p>
                <ul className="flex flex-col gap-1">
                  {manualRows.map((r) => (
                    <li key={r.id} className="flex items-baseline justify-between gap-3 text-sm">
                      <span className="min-w-0 truncate">{r.label}</span>
                      {hidden ? (
                        <span className="shrink-0 text-muted">
                          <span aria-hidden>{HIDDEN}</span>
                          <span className="sr-only">{HIDDEN_LABEL}</span>
                        </span>
                      ) : (
                        <span className={`shrink-0 tabular-nums ${r.changed && current ? 'font-medium' : 'text-muted'}`}>
                          {fmtManual(r, r.backup)} × {current ? fmtManual(r, r.current) : 'hoje não aberto'}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {hasCurrent && (
              <>
                <p className="text-xs text-muted">
                  Antes de substituir, baixe uma cópia do que está no aparelho agora. A cópia é o cofre cifrado — só abre com a sua senha, neste app.
                </p>
                <button
                  type="button"
                  onClick={downloadCurrent}
                  disabled={copying}
                  className="h-11 rounded-xl border border-border px-4 text-sm font-medium active:bg-surface-2 disabled:opacity-50"
                >
                  {copying ? 'Baixando…' : copied ? 'Cópia baixada ✓' : 'Baixar cópia do atual'}
                </button>
                {copied && <p className="text-xs text-muted">Arquivo em Downloads. Guarde-a até confirmar que o backup é o certo.</p>}
                {saveFailed && <p className="text-xs text-loss">A cópia é do último estado salvo, não do atual na tela.</p>}
              </>
            )}
            <button
              type="button"
              onClick={confirmRestore}
              disabled={busy}
              className="h-12 rounded-xl bg-primary font-medium text-primary-foreground disabled:opacity-50"
            >
              {busy ? 'Restaurando…' : 'Substituir tudo pelo backup'}
            </button>
          </>
        )}
      </form>
    </Modal>
  )
}
