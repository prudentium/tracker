import { useState } from 'react'
import { HIDDEN, fmtBrl, fmtPct, fmtSats, fmtUsd, relativeTime, signedBrl } from '../lib/format'
import type { totals } from '../lib/portfolio'
import Segmented from './Segmented'

interface Props {
  total: ReturnType<typeof totals>
  /** Equivalente em sats dos ativos escolhidos, a outra lente do total. */
  equivalentSats: number
  pricesAt?: string
  hidden: boolean
}

/**
 * O número da home, e só ele: lente reais/sats, dólar quieto e L/P numa
 * pílula curta. A ressalva inteira mora no detalhe do L/P; aqui fica
 * "est.", com o nome acessível dizendo o resto.
 */
export default function Summary({ total, equivalentSats, pricesAt, hidden }: Props) {
  const [lens, setLens] = useState<'brl' | 'sats'>('brl')
  const h = (s: string) => (hidden ? HIDDEN : s)
  const tone =
    total.pnl > 0 ? 'bg-gain/12 text-gain' : total.pnl < 0 ? 'bg-loss/12 text-loss' : 'bg-surface text-muted'
  const caveat = [total.estimated && 'estimado', total.partial && 'só na parte com preço'].filter(Boolean).join(', ')

  return (
    <section aria-label="Patrimônio total" className="flex flex-col gap-1 pt-3">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-muted">
          Patrimônio <span className="text-xs">· {relativeTime(pricesAt)}</span>
        </p>
        <Segmented value={lens} onChange={setLens} label="Moeda do total" options={[['brl', 'R$'], ['sats', 'sats']]} />
      </div>
      {/* SF do sistema, sem webfont: a elegância é escala e peso. 600, não
          700 (negrito grande floresce sobre preto), tracking apertado, e a
          moeda menor e quieta — o número é a notícia, ela é o rótulo. */}
      <p className="tabular text-[clamp(2.25rem,11vw,2.75rem)] leading-[1.05] font-semibold tracking-[-0.02em]">
        {hidden ? (
          HIDDEN
        ) : lens === 'brl' ? (
          <>
            <span className="text-[0.58em] font-medium text-muted">R$ </span>
            {fmtBrl(total.brl).replace(/^R\$\s*/, '')}
          </>
        ) : (
          <>
            {fmtSats(equivalentSats).replace(/ sats$/, '')}
            <span className="text-[0.58em] font-medium text-muted"> sats</span>
          </>
        )}
      </p>
      <div className="tabular flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm">
        <span className="text-muted">{h(lens === 'brl' ? fmtUsd(total.usd) : fmtBrl(total.brl))}</span>
        {total.cost > 0 &&
          (hidden ? (
            <span className="text-muted">{HIDDEN}</span>
          ) : (
            <span
              className={`rounded-full px-2.5 py-0.5 text-[13px] font-medium ${tone}`}
              title={caveat || undefined}
            >
              {signedBrl(total.pnl)} · {fmtPct(total.pnlPct)}
              {caveat && <span className="opacity-70"> est.<span className="sr-only"> ({caveat})</span></span>}
            </span>
          ))}
      </div>
    </section>
  )
}
