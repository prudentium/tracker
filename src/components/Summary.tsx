import { useEffect, useRef, useState } from 'react'
import { HIDDEN, fmtPct, fmtSats, fmtUsd, relativeTime, signedUsd } from '../lib/format'
import { countAt, shouldCount } from '../lib/motion'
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
 * O número da home, e só ele: lente dólar/sats e L/P numa
 * pílula curta. A ressalva inteira mora no detalhe do L/P; aqui fica
 * "est." e "parcial" separados — estimado é preço do dia da entrada,
 * parcial é faltar custo de BTC (caixa fica fora do L/P de propósito) — com o nome acessível dizendo o resto.
 */
/**
 * O número conta até o valor novo quando a atualização chega — só mudança
 * pequena (regras em motion.ts), nunca com movimento reduzido nem com os
 * saldos ocultos. Atualização pinta preços e ativos conforme chegam: cada
 * chegada reaponta a conta de onde ela está, sem voltar ao início.
 */
function useCounted(value: number, enabled: boolean): number {
  const [shown, setShown] = useState(value)
  const shownRef = useRef(value)
  useEffect(() => {
    const from = shownRef.current
    if (from === value) return
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (!shouldCount(from, value, enabled && !reduced)) {
      shownRef.current = value
      setShown(value)
      return
    }
    const start = performance.now()
    let frame = requestAnimationFrame(function tick(now) {
      const next = countAt(from, value, now - start)
      shownRef.current = next
      setShown(next)
      if (next !== value) frame = requestAnimationFrame(tick)
    })
    return () => cancelAnimationFrame(frame)
  }, [value, enabled])
  return shown
}

export default function Summary({ total, equivalentSats, pricesAt, hidden }: Props) {
  const [lens, setLens] = useState<'usd' | 'sats'>('usd')
  const h = (s: string) => (hidden ? HIDDEN : s)
  const tone =
    total.pnl > 0 ? 'bg-gain/12 text-gain' : total.pnl < 0 ? 'bg-loss/12 text-loss' : 'bg-surface text-muted'
  const caveat = [total.estimated && 'estimado', total.partial && 'só na parte com preço'].filter(Boolean).join(', ')
  // Cada régua conta na sua: trocar de lente não conta de uma para a outra.
  const usd = useCounted(total.usd, !hidden)
  const sats = useCounted(equivalentSats, !hidden)
  const tags = [total.estimated && 'est.', total.partial && 'parcial'].filter(Boolean).join(' · ')

  return (
    <section aria-label="Patrimônio total" className="flex flex-col gap-1 pt-3">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-muted">
          Patrimônio <span className="text-xs">· {relativeTime(pricesAt)}</span>
        </p>
        <Segmented value={lens} onChange={setLens} label="Moeda do total" options={[['usd', 'US$'], ['sats', 'sats']]} />
      </div>
      {/* SF do sistema, sem webfont: a elegância é escala e peso. 600, não
          700 (negrito grande floresce sobre preto), tracking apertado, e a
          moeda menor e quieta — o número é a notícia, ela é o rótulo. */}
      <p className="tabular text-[clamp(2.25rem,11vw,2.75rem)] leading-[1.05] font-semibold tracking-[-0.02em]">
        {hidden ? (
          HIDDEN
        ) : (
          <span key={lens} className="lens-enter">
            {lens === 'usd' ? (
              <>
                <span className="text-[0.58em] font-medium text-muted">US$ </span>
                {fmtUsd(usd).replace(/^US\$\s*/, '')}
              </>
            ) : (
              <>
                {fmtSats(sats).replace(/ sats$/, '')}
                <span className="text-[0.58em] font-medium text-muted"> sats</span>
              </>
            )}
          </span>
        )}
      </p>
      <div className="tabular flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm">
        {lens === 'sats' && <span className="text-muted">{h(fmtUsd(usd))}</span>}
        {total.cost > 0 &&
          (hidden ? (
            <span className="text-muted">{HIDDEN}</span>
          ) : (
            <span
              className={`rounded-full px-2.5 py-0.5 text-[13px] font-medium ${tone}`}
              title={caveat || undefined}
            >
              {signedUsd(total.pnl)} · {fmtPct(total.pnlPct)}
              {tags && <span className="opacity-70"> {tags}<span className="sr-only"> ({caveat})</span></span>}
            </span>
          ))}
      </div>
    </section>
  )
}
