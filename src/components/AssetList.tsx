import { AlertCircle, ChevronRight } from 'lucide-react'
import { HIDDEN, fmtBrl, fmtPct, fmtQty, relativeTime, signedBrl } from '../lib/format'
import { KIND_INFO, type AssetValuation } from '../lib/portfolio'
import type { Asset } from '../lib/types'

interface Props {
  vals: AssetValuation[]
  totalBrl: number
  hasPrices: boolean
  hidden: boolean
  onSelect: (a: Asset) => void
}

export default function AssetList({ vals, totalBrl, hasPrices, hidden, onSelect }: Props) {
  if (vals.length === 0) {
    return (
      <p className="rounded-xl border border-dashed border-border p-6 text-center text-sm leading-relaxed text-muted">
        Nenhum ativo ainda. Adicione um endereço BTC, xpub, endereço USDC na Base ou um ativo manual.
      </p>
    )
  }

  const h = (s: string) => (hidden ? HIDDEN : s)

  return (
    <ul className="flex flex-col divide-y divide-border overflow-hidden rounded-xl bg-surface">
      {vals.map((v) => {
        const info = KIND_INFO[v.asset.kind]
        const share = totalBrl > 0 ? v.valueBrl / totalBrl : 0
        const tone = v.pnlBrl > 0 ? 'text-gain' : v.pnlBrl < 0 ? 'text-loss' : 'text-muted'
        return (
          <li key={v.asset.id}>
            <button
              type="button"
              onClick={() => onSelect(v.asset)}
              className="flex min-h-16 w-full items-center gap-3 px-4 py-3 text-left active:bg-surface-2"
            >
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="flex items-center gap-1.5 truncate text-[17px] font-medium">
                  {v.asset.label}
                  {v.asset.error && <AlertCircle className="size-4 shrink-0 text-loss" aria-label="Erro ao atualizar" />}
                </span>
                <span className="tabular text-[13px] text-muted">
                  {v.asset.label !== info.name && `${info.name} · `}{h(`${fmtQty(v.asset.quantity)} ${info.unit}`)}
                  {info.auto && ` · ${relativeTime(v.asset.updatedAt)}`}
                </span>
              </div>
              <div className="flex shrink-0 flex-col items-end gap-0.5">
                <span className="tabular font-medium">{h(fmtBrl(v.valueBrl))}</span>
                <span className="tabular text-xs">
                  {/* Oculto: nem percentual, nem fatia, nem a cor do sinal.
                      Sem preços ainda, L/P leria como perda de 100%. */}
                  {hidden ? (
                    <span className="text-muted">{HIDDEN}</span>
                  ) : hasPrices && v.costBrl > 0 ? (
                    <span className={tone}>
                      {signedBrl(v.pnlBrl)} ({fmtPct(v.pnlPct)}){v.pnlEstimated ? ' est.' : ''}
                      {v.unpricedSats > 0 && <span className="text-muted"> · parte sem preço</span>}
                    </span>
                  ) : hasPrices && v.unpricedSats > 0 ? (
                    <span className="text-muted">L/P sem preço</span>
                  ) : hasPrices ? (
                    <span className="text-muted">{fmtPct(share).replace('+', '')} do total</span>
                  ) : (
                    <span className="text-muted">—</span>
                  )}
                </span>
              </div>
              <ChevronRight className="size-4 shrink-0 text-muted" aria-hidden />
            </button>
          </li>
        )
      })}
    </ul>
  )
}
