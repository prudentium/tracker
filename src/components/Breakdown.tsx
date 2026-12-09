import { useState } from 'react'
import { Check, ChevronRight } from 'lucide-react'
import { HIDDEN, fmtSats, fmtUsd } from '../lib/format'
import { breakdown, type AssetValuation } from '../lib/portfolio'
import AssetIcon from './AssetIcon'
import Modal from './Modal'

interface Props {
  vals: AssetValuation[]
  hidden: boolean
  onToggle: (id: string) => void
}

function Stat({ title, value, sub, dot }: { title: string; value: string; sub: string; dot: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 px-4 py-3">
      <span className="flex items-center gap-1.5 text-xs text-muted">
        <span aria-hidden className={`size-2 rounded-full ${dot}`} />
        {title}
      </span>
      <span className="tabular truncate text-[17px] font-semibold">{value}</span>
      <span className="tabular truncate text-xs text-muted">{sub}</span>
    </div>
  )
}

/**
 * Alocação numa barra e dois números, não um painel. Quais ativos entram no
 * equivalente é ajuste raro: mora numa folha, a um toque, sem chips laranja
 * nem parágrafo de instrução na home.
 */
export default function Breakdown({ vals, hidden, onToggle }: Props) {
  const [open, setOpen] = useState(false)
  if (vals.length === 0) return null
  const b = breakdown(vals)
  const h = (s: string) => (hidden ? HIDDEN : s)
  const total = b.btc.usd + b.fiat.usd
  const btcShare = total > 0 ? (b.btc.usd / total) * 100 : 0

  return (
    <section aria-label="Alocação" className="overflow-hidden rounded-2xl bg-surface">
      {/* Oculto: a barra não conta a proporção. */}
      <div aria-hidden className="flex h-1.5 bg-surface-2">
        {!hidden && total > 0 && (
          <>
            <span className="bg-primary" style={{ width: `${btcShare}%` }} />
            <span className="flex-1 bg-[#2775ca]" />
          </>
        )}
      </div>
      <div className="grid grid-cols-2 divide-x divide-border">
        <Stat title="Bitcoin" dot="bg-primary" value={h(fmtSats(b.btc.sats))} sub={h(fmtUsd(b.btc.usd))} />
        <Stat title="Dólar e real" dot="bg-[#2775ca]" value={h(fmtUsd(b.fiat.usd))} sub={"\u00a0"} />
      </div>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex min-h-12 w-full items-center gap-2 border-t border-border px-4 text-left text-sm active:bg-surface-2"
      >
        <span className="flex-1 text-muted">Equivalente em sats</span>
        <span className="tabular font-medium">{h(fmtSats(b.equivalentSats))}</span>
        <ChevronRight className="size-4 shrink-0 text-muted" aria-hidden />
      </button>

      {open && (
        <Modal title="Equivalente em sats" onClose={() => setOpen(false)}>
          <p className="mb-3 text-sm text-muted">Ativos marcados, convertidos ao preço de agora.</p>
          <div className="flex flex-wrap gap-2">
            {vals.map((v) => {
              const on = v.asset.inEquivalent !== false
              return (
                <button
                  key={v.asset.id}
                  type="button"
                  aria-pressed={on}
                  onClick={() => onToggle(v.asset.id)}
                  className={`glass flex min-h-11 items-center gap-1.5 rounded-full py-1 pr-4 pl-1.5 text-[15px] font-medium motion-safe:transition-transform motion-safe:active:scale-95 ${
                    on ? 'text-primary' : 'text-muted opacity-60'
                  }`}
                >
                  <AssetIcon kind={v.asset.kind} size={24} />
                  {on && <Check className="size-4" aria-hidden />}
                  {v.asset.label}
                </button>
              )
            })}
          </div>
        </Modal>
      )}
    </section>
  )
}
