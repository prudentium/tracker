import { ScanSearch } from 'lucide-react'

interface Props {
  manualOnly: boolean
  refreshing: boolean
  onManualOnly: (manualOnly: boolean) => void
  onFullScan: () => void
}

/** Quando atualizar, e a saída para varrer o intervalo completo na mão. */
export default function RefreshSetting({ manualOnly, refreshing, onManualOnly, onFullScan }: Props) {
  return (
    <section aria-labelledby="refresh-title" className="flex flex-col gap-2">
      <h2 id="refresh-title" className="section-title">
        Atualização
      </h2>
      <div className="flex flex-col divide-y divide-border overflow-hidden rounded-xl bg-surface">
        <div className="flex min-h-12 items-center justify-between gap-4 px-4 py-2">
          <p className="text-[17px]">Só ao tocar em atualizar</p>
          <button
            type="button"
            role="switch"
            aria-checked={manualOnly}
            aria-label="Só ao tocar em atualizar"
            onClick={() => onManualOnly(!manualOnly)}
            className={`relative h-8 w-13 shrink-0 rounded-full transition-colors motion-reduce:transition-none ${manualOnly ? 'bg-gain' : 'bg-surface-2'}`}
          >
            <span
              aria-hidden
              className={`absolute top-0.5 left-0.5 size-7 rounded-full bg-white shadow motion-safe:transition-transform motion-safe:duration-200 ${manualOnly ? 'translate-x-5' : ''}`}
            />
          </button>
        </div>
        <button
          type="button"
          onClick={onFullScan}
          disabled={refreshing}
          className="flex h-12 items-center gap-3 px-4 text-left text-sm active:bg-surface-2 disabled:opacity-50"
        >
          <ScanSearch className="size-4 text-muted" aria-hidden />
          Varrer todos os endereços
        </button>
      </div>
      <p className="px-1 text-xs leading-relaxed text-muted">
        Ligado, abrir o app não consulta servidor nenhum. A atualização rápida confere os endereços
        até o último usado conhecido e os 5 seguintes de cada cadeia; uma vez por semana, ou ao
        varrer tudo, ela confere o intervalo completo de 20. Saldo que chegue a mais de 5 endereços
        além do último usado só aparece nessa varredura completa.
      </p>
    </section>
  )
}
