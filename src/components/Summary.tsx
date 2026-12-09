import { HIDDEN, fmtBrl, fmtPct, fmtUsd, signedBrl } from '../lib/format'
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
      <p className="tabular text-[44px] leading-[1.1] font-bold tracking-tight">{h(fmtBrl(total.brl))}</p>
      <p className="tabular flex flex-wrap gap-x-3 text-sm text-muted">
        <span>{h(fmtUsd(total.usd))}</span>
      </p>
      {total.cost > 0 &&
        (hidden ? (
          // Percentual e cor também contam: oculto é só pontos, em cinza.
          <p className="tabular mt-1 text-sm text-muted">{HIDDEN}</p>
        ) : (
          <p className={`tabular mt-1 text-sm ${tone}`}>
            {signedBrl(total.pnl)} ({fmtPct(total.pnlPct)}) <span className="text-muted">{total.estimated ? 'estimado, ' : ''}{total.partial ? 'na parte com preço' : 'sobre o custo'}</span>
          </p>
        ))}
    </section>
  )
}
