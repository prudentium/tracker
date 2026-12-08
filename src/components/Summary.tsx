import { HIDDEN, fmtBrl, fmtPct, fmtSats, fmtUsd, signedBrl } from '../lib/format'
import type { totals } from '../lib/portfolio'

interface Props {
  total: ReturnType<typeof totals>
  hidden: boolean
}

export default function Summary({ total, hidden }: Props) {
  const h = (s: string) => (hidden ? HIDDEN : s)
  const tone = total.pnl > 0 ? 'text-gain' : total.pnl < 0 ? 'text-loss' : 'text-muted'

  return (
    <section aria-label="Patrimônio total" className="flex flex-col gap-1 pt-4">
      <p className="text-sm text-muted">Patrimônio total</p>
      <p className="tabular text-4xl font-semibold tracking-tight">{h(fmtBrl(total.brl))}</p>
      <p className="tabular flex flex-wrap gap-x-3 text-sm text-muted">
        <span>{h(fmtUsd(total.usd))}</span>
        <span aria-hidden>·</span>
        <span>{h(fmtSats(total.sats))}</span>
      </p>
      {total.cost > 0 && (
        <p className={`tabular mt-1 text-sm ${tone}`}>
          {h(signedBrl(total.pnl))} ({fmtPct(total.pnlPct)}) <span className="text-muted">sobre o custo</span>
        </p>
      )}
    </section>
  )
}
