import { HIDDEN, fmtBrl, fmtSats, fmtUsd } from '../lib/format'
import { breakdown, type AssetValuation } from '../lib/portfolio'

interface Props {
  vals: AssetValuation[]
  hidden: boolean
  onToggle: (id: string) => void
}

function Row({ title, value, sub }: { title: string; value: string; sub: string }) {
  return (
    <li className="flex min-h-16 items-center justify-between gap-3 px-4 py-3">
      <span className="text-[17px]">{title}</span>
      <span className="tabular flex flex-col items-end">
        <span className="text-[17px] font-semibold">{value}</span>
        <span className="text-[13px] text-muted">{sub}</span>
      </span>
    </li>
  )
}

export default function Breakdown({ vals, hidden, onToggle }: Props) {
  if (vals.length === 0) return null
  const b = breakdown(vals)
  const h = (s: string) => (hidden ? HIDDEN : s)

  return (
    <section aria-label="Resumo por tipo" className="flex flex-col gap-2">
      <ul className="divide-y divide-border overflow-hidden rounded-xl bg-surface">
        <Row title="Meu Bitcoin" value={h(fmtSats(b.btc.sats))} sub={h(`${fmtBrl(b.btc.brl)} · ${fmtUsd(b.btc.usd)}`)} />
        <Row title="Dólar e real" value={h(fmtUsd(b.fiat.usd))} sub={h(fmtBrl(b.fiat.brl))} />
        <Row title="Equivalente em sats" value={h(fmtSats(b.equivalentSats))} sub="se tudo fosse bitcoin" />
        <li className="flex flex-wrap gap-2 px-4 py-3">
          {vals.map((v) => {
            const on = v.asset.inEquivalent !== false
            return (
              <button
                key={v.asset.id}
                type="button"
                aria-pressed={on}
                onClick={() => onToggle(v.asset.id)}
                className={`min-h-11 rounded-full px-4 text-[15px] ${on ? 'bg-primary/15 text-primary' : 'bg-surface-2 text-muted line-through'}`}
              >
                {v.asset.label}
              </button>
            )
          })}
        </li>
      </ul>
      <p className="px-1 text-xs text-muted">Toque num ativo para incluir ou tirar do equivalente em sats.</p>
    </section>
  )
}
