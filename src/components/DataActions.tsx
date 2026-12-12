import { useState } from 'react'
import { Download, FileSpreadsheet, KeyRound, Upload } from 'lucide-react'
import type { CryptoSession, EncryptedBlob } from '../lib/crypto'
import { buildCsv, downloadFile, stamp } from '../lib/export'
import { fmtDayLong } from '../lib/format'
import type { VaultData } from '../lib/types'
import { encryptVault, latestActivityDay } from '../lib/vault'
import ChangePasswordDialog from './ChangePasswordDialog'
import RestoreDialog from './RestoreDialog'

interface Props {
  data: VaultData
  session: CryptoSession
  onReplace: (s: CryptoSession, d: VaultData, blob: EncryptedBlob, password: string) => Promise<void>
  onChangePassword: (currentPassword: string, newPassword: string) => Promise<void>
  onBackup: () => void
  /** Uma gravação falhou: a cópia do atual é do último estado salvo. */
  saveFailed: boolean
  /** Espera a fila de gravação esvaziar, sem gravar nada. */
  onDrainSave: () => Promise<void>
  /** Aviso transitório na home (ex.: restore concluído). */
  onNotice: (msg: string) => void
}

/** Exportar CSV, gerar backup cifrado e restaurar backup. */
export default function DataActions({ data, session, onReplace, onChangePassword, onBackup, saveFailed, onDrainSave, onNotice }: Props) {
  const [restoring, setRestoring] = useState(false)
  const [changingPassword, setChangingPassword] = useState(false)
  const [passwordChanged, setPasswordChanged] = useState(false)
  const [backupFailed, setBackupFailed] = useState(false)

  async function backup() {
    try {
      // Mesma porta do cofre: backup que não abriria não é baixado.
      const blob = await encryptVault(session, data)
      downloadFile(`vigia-backup-${stamp()}.json`, JSON.stringify(blob), 'application/json')
      setBackupFailed(false)
      onBackup()
    } catch {
      setBackupFailed(true)
    }
  }

  const csv = () => downloadFile(`vigia-${stamp()}.csv`, buildCsv(data), 'text/csv;charset=utf-8')

  const btn = 'flex h-12 items-center gap-3 px-4 text-left text-sm active:bg-surface-2'

  return (
    <section aria-labelledby="data-title" className="flex flex-col gap-3">
      <h2 id="data-title" className="section-title">
        Dados
      </h2>
      <div className="flex flex-col divide-y divide-border overflow-hidden rounded-xl bg-surface">
        <button type="button" onClick={csv} className={btn}>
          <FileSpreadsheet className="size-4 text-muted" aria-hidden />
          Exportar CSV
        </button>
        <button type="button" onClick={backup} className={btn}>
          <Download className="size-4 text-muted" aria-hidden />
          Baixar backup cifrado
        </button>
        <button type="button" onClick={() => setRestoring(true)} className={btn}>
          <Upload className="size-4 text-muted" aria-hidden />
          Restaurar backup
        </button>
        <button type="button" onClick={() => setChangingPassword(true)} className={btn}>
          <KeyRound className="size-4 text-muted" aria-hidden />
          Trocar senha
        </button>
      </div>
      <p className="px-1 text-xs leading-relaxed text-muted">
        O CSV traz seus saldos e valores em texto aberto — guarde-o num lugar seguro.
      </p>
      {backupFailed && (
        <p role="alert" className="text-sm text-loss">
          Não foi possível gerar o backup. Nada foi alterado.
        </p>
      )}
      {passwordChanged && (
        <p role="status" className="text-sm text-gain">
          Senha trocada. Baixe um backup novo: os antigos continuam com a senha antiga.
        </p>
      )}
      {changingPassword && (
        <ChangePasswordDialog
          onClose={() => setChangingPassword(false)}
          onChangePassword={async (current, next) => {
            await onChangePassword(current, next)
            setPasswordChanged(true)
          }}
        />
      )}
      {restoring && (
        <RestoreDialog
          onClose={() => setRestoring(false)}
          current={data}
          hidden={data.settings.hideBalances}
          onDrainSave={onDrainSave}
          saveFailed={saveFailed}
          onRestored={async (s, d, blob, password) => {
            // O restore é enfileirado com as gravações (ver App): a folha
            // só fecha depois que ele termina de fato.
            await onReplace(s, d, blob, password)
            const day = latestActivityDay(d)
            onNotice(day ? `Backup de ${fmtDayLong(day)} restaurado.` : 'Backup restaurado.')
            setRestoring(false)
          }}
        />
      )}
    </section>
  )
}
