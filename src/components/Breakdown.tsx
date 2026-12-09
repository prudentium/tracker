import { HIDDEN, fmtBrl, fmtSats, fmtUsd } from '../lib/format'
import { breakdown, type AssetValuation } from '../lib/portfolio'

interface Props {
  vals: AssetValuation[]
  hidden: boolean
  onToggle: (id: string) => void
}

const card = 'flex flex-col gap-1 rounded-2xl border border-border bg-surface p-4'

export default function Breakdown({ vals, hidden, onToggle }: Props) {
  if (vals.length === 0) return null
  const b = breakdown(vals)
  const h = (s: string) => (hidden ? HIDDEN : s)

  return (
    <section aria-label="Separação por tipo" className="flex flex-col gap-3">
      <div className={card}>
        <h2 className="text-sm text-muted">Meu Bitcoin</h2>
        <p className="tabular text-2xl font-semibold">{h(fmtSats(b.btc.sats))}</p>
        <p className="tabular text-sm text-muted">
          {h(fmtBrl(b.btc.brl))} · {h(fmtUsd(b.btc.usd))}
        </p>
      </div>

      <div className={card}>
        <h2 className="text-sm text-muted">Dólar e real</h2>
        <p className="tabular text-2xl font-semibold">{h(fmtUsd(b.fiat.usd))}</p>
        <p className="tabular text-sm text-muted">{h(fmtBrl(b.fiat.brl))}</p>
      </div>

      <div className={card}>
        <h2 className="text-sm text-muted">Equivalente em sats</h2>
        <p className="tabular text-2xl font-semibold">{h(fmtSats(b.equivalentSats))}</p>
        <p className="text-xs text-muted">Toque para incluir ou tirar da conta.</p>
        <div className="mt-1 flex flex-wrap gap-2">
          {vals.map((v) => {
            const on = v.asset.inEquivalent !== false
            return (
              <button
                key={v.asset.id}
                type="button"
                aria-pressed={on}
                onClick={() => onToggle(v.asset.id)}
                className={`min-h-11 rounded-xl border px-3 text-sm ${on ? 'border-primary text-primary' : 'border-border text-muted line-through'}`}
              >
                {v.asset.label}
              </button>
            )
          })}
        </div>
      </div>
    </section>
  )
}
