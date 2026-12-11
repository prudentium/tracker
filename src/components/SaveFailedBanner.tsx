import { useState } from 'react'
import { X } from 'lucide-react'

interface Props {
  /** Baixa um backup cifrado do cofre atual, como o de Ajustes. */
  onBackup: () => Promise<void>
  /** Esconde o aviso até a próxima falha de gravação. */
  onDismiss: () => void
}

/**
 * A gravação falhou e o cofre anterior continua intacto — o aviso
 * sozinho não resolve nada. O botão baixa um backup do que está na
 * tela agora, antes que se perca; o × dispensa o aviso, sem fingir
 * que a gravação passou a funcionar: a próxima falha mostra de novo.
 */
export default function SaveFailedBanner({ onBackup, onDismiss }: Props) {
  const [backupFailed, setBackupFailed] = useState(false)

  async function backupNow() {
    try {
      await onBackup()
      setBackupFailed(false)
    } catch {
      setBackupFailed(true)
    }
  }

  return (
    <div
      role="alert"
      className="fixed inset-x-4 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-30 rounded-xl bg-loss p-3 text-sm text-white"
    >
      <div className="flex items-start justify-between gap-2">
        <p>Não foi possível salvar. O cofre anterior continua intacto.</p>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dispensar aviso"
          className="grid size-11 shrink-0 -m-2 place-items-center rounded-xl"
        >
          <X className="size-5" aria-hidden />
        </button>
      </div>
      {backupFailed && <p className="mt-1">Não foi possível gerar o backup. Nada foi alterado.</p>}
      <button
        type="button"
        onClick={backupNow}
        className="mt-2 flex min-h-11 items-center rounded-xl border border-white/40 px-3 font-medium"
      >
        Fazer backup agora
      </button>
    </div>
  )
}
