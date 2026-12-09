import { useState } from 'react'
import { Download, FileSpreadsheet, Upload } from 'lucide-react'
import { encryptJson, type CryptoSession } from '../lib/crypto'
import { buildCsv, downloadFile, stamp } from '../lib/export'
import type { VaultData } from '../lib/types'
import RestoreDialog from './RestoreDialog'

interface Props {
  data: VaultData
  session: CryptoSession
  onReplace: (s: CryptoSession, d: VaultData) => void
  onBackup: () => void
}

/** Exportar CSV, gerar backup cifrado e restaurar backup. */
export default function DataActions({ data, session, onReplace, onBackup }: Props) {
  const [restoring, setRestoring] = useState(false)

  async function backup() {
    const blob = await encryptJson(session, data)
    downloadFile(`carteira-backup-${stamp()}.json`, JSON.stringify(blob), 'application/json')
    onBackup()
  }

  const csv = () => downloadFile(`carteira-${stamp()}.csv`, buildCsv(data), 'text/csv;charset=utf-8')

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
      </div>
      <p className="text-xs leading-relaxed text-muted">
        O backup é cifrado com a sua senha atual. Para restaurar, você precisará dela. O CSV é
        texto puro, mas não inclui endereços, xpubs nem descriptors.
      </p>
      <p className="text-xs leading-relaxed text-muted">
        Privacidade: os saldos são consultados no mempool.space (ou no blockstream.info) e num
        RPC público da Base, direto deste aparelho. Esses servidores veem o seu IP e podem
        ligar entre si os endereços consultados. O xpub em si nunca sai daqui: os endereços são
        derivados no aparelho.
      </p>
      {restoring && (
        <RestoreDialog
          onClose={() => setRestoring(false)}
          onRestored={(s, d) => {
            setRestoring(false)
            onReplace(s, d)
          }}
        />
      )}
    </section>
  )
}
