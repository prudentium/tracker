import { AlertCircle, ChevronRight } from 'lucide-react'
import { HIDDEN, fmtBrl, fmtPct, fmtQty, fmtSats, relativeTime, signedBrl } from '../lib/format'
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
 * BTC), valor e — quando existe — L/P. Fatia do total já está na barra de
 * alocação; frescor só aparece quando o saldo está velho ou falhou.
 */
export default function AssetList({ vals, hasPrices, hidden, onSelect }: Props) {
  if (vals.length === 0) {
    return (
      <p className="rounded-2xl border border-dashed border-border p-6 text-center text-sm text-muted">
        Nenhum ativo ainda.
      </p>
    )
  }

  const h = (s: string) => (hidden ? HIDDEN : s)

  return (
    <ul className="flex flex-col divide-y divide-border overflow-hidden rounded-2xl bg-surface">
      {vals.map((v) => {
        const info = KIND_INFO[v.asset.kind]
        const tone = v.pnlBrl > 0 ? 'text-gain' : v.pnlBrl < 0 ? 'text-loss' : 'text-muted'
        const qty = info.btcBased ? fmtSats(v.asset.quantity * 1e8) : `${fmtQty(v.asset.quantity, 2)} ${info.unit}`
        const stale =
          info.auto && (!v.asset.updatedAt || Date.now() - new Date(v.asset.updatedAt).getTime() > 3_600_000)
        return (
          <li key={v.asset.id}>
            <button
              type="button"
              onClick={() => onSelect(v.asset)}
              className="flex min-h-16 w-full items-center gap-3 px-4 py-2.5 text-left active:bg-surface-2"
            >
              <AssetIcon kind={v.asset.kind} />
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="flex items-center gap-1.5 text-[17px] font-medium">
                  <span className="truncate">{v.asset.label}</span>
                  {v.asset.error && <AlertCircle className="size-4 shrink-0 text-loss" aria-label="Erro ao atualizar" />}
                </span>
                <span className="tabular truncate text-[13px] text-muted">
                  {h(qty)}
                  {(stale || v.asset.error) && ` · ${relativeTime(v.asset.updatedAt)}`}
                </span>
              </div>
              <div className="flex shrink-0 flex-col items-end gap-0.5">
                <span className="tabular text-[17px] font-medium">{h(fmtBrl(v.valueBrl))}</span>
                {/* Oculto: nem percentual nem a cor do sinal. Sem preços, L/P
                    leria como perda de 100%. */}
                {!hidden && hasPrices && v.costBrl > 0 && (
                  <span className={`tabular text-xs ${tone}`}>
                    {signedBrl(v.pnlBrl)} · {fmtPct(v.pnlPct)}
                    {(v.pnlEstimated || v.unpricedSats > 0) && <span className="opacity-70"> est.</span>}
                  </span>
                )}
                {!hidden && hasPrices && v.costBrl === 0 && v.unpricedSats > 0 && (
                  <span className="text-xs text-muted">sem preço</span>
                )}
              </div>
              <ChevronRight className="size-4 shrink-0 text-muted" aria-hidden />
            </button>
          </li>
        )
      })}
    </ul>
  )
}
