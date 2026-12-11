import { AlertCircle } from 'lucide-react'
import { HIDDEN, fmtQty, fmtSats, fmtUsd, hideValue, relativeTime } from '../lib/format'
import { KIND_INFO, type AssetValuation } from '../lib/portfolio'
import type { Asset } from '../lib/types'
import AssetIcon from './AssetIcon'

interface Props {
  vals: AssetValuation[]
  hasPrices: boolean
  hidden: boolean
  onSelect: (a: Asset) => void
}

/**
 * Linha sempre igual: nome, quantidade curta (sats, não fração longa de
 * BTC) e valor. Fatia do total já está na barra de alocação; frescor só
 * aparece quando o saldo está velho ou falhou. Sem preço, a linha diz
 * "sem preço" — nunca US$ 0,00 por falta de preço.
 *
 * Nome salvo nunca é encurtado nos dados; nome personalizado muito longo
 * continua truncando na tela, inteiro no formulário.
 */
export default function AssetList({ vals, hasPrices, hidden, onSelect }: Props) {
  if (vals.length === 0) {
    return (
      <p className="rounded-2xl border border-dashed border-border p-6 text-center text-sm text-muted">
        Nenhum ativo ainda. Toque no + acima para adicionar o primeiro.
      </p>
    )
  }

  const h = (s: string) => hideValue(hidden, s)

  return (
    <ul className="flex flex-col divide-y divide-border overflow-hidden rounded-2xl bg-surface">
      {vals.map((v) => {
        const info = KIND_INFO[v.asset.kind]
        const qty = info.btcBased ? fmtSats(v.asset.quantity * 1e8) : `${fmtQty(v.asset.quantity, 2)} ${info.unit}`
        const stale =
          info.auto && (!v.asset.updatedAt || Date.now() - new Date(v.asset.updatedAt).getTime() > 3_600_000)
        // Sem preço, o valor é "sem preço": quantidade maior que zero com
        // valor zero é falta de preço, não patrimônio zero.
        const noPrice = !hasPrices && v.asset.quantity > 0
        // Poeira: valor positivo que arredonda para US$ 0,00 não é zero —
        // é pequeno demais para mostrar. Zero de verdade continua 0,00.
        const dust = !noPrice && v.valueUsd > 0 && v.valueUsd < 0.005
        return (
          <li key={v.asset.id}>
            <button
              type="button"
              data-focus-return={`asset-${v.asset.id}`}
              onClick={() => onSelect(v.asset)}
              className="grid min-h-16 w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 px-4 py-2.5 text-left active:bg-surface-2"
            >
              <span className="row-span-2">
                <AssetIcon kind={v.asset.kind} />
              </span>
              <span className="flex min-w-0 items-center gap-1.5 text-[17px] font-medium">
                <span className="truncate">{v.asset.label}</span>
                {v.asset.error && <AlertCircle className="size-4 shrink-0 text-loss" aria-label="Erro ao atualizar" />}
              </span>
              <span className="tabular text-[17px] font-medium whitespace-nowrap">
                {hidden ? HIDDEN : noPrice ? <span className="text-muted">sem preço</span> : dust ? <span className="text-muted">—</span> : fmtUsd(v.valueUsd)}
              </span>
              <span className="col-span-2 flex min-w-0 items-baseline justify-between gap-3">
                <span className="tabular truncate text-[13px] text-muted">
                  {h(qty)}
                  {(stale || v.asset.error) && ` · ${relativeTime(v.asset.updatedAt)}`}
                </span>
              </span>
            </button>
          </li>
        )
      })}
    </ul>
  )
}
