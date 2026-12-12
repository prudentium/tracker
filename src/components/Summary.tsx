import { useEffect, useRef, useState } from 'react'
import { fmtSats, fmtUsd, hideValue, relativeTime } from '../lib/format'
import { countAt, shouldCount } from '../lib/motion'
import type { totals } from '../lib/portfolio'
import HiddenValue from './HiddenValue'
import Segmented from './Segmented'

interface Props {
  total: ReturnType<typeof totals>
  pricesAt?: string
  /** Algum ativo com saldo sem preço: o total pode parecer completo sem ser. */
  unpriced: boolean
  hidden: boolean
  /** Lightning, fora do total: saldo para gastar, em sats e em dólar quando há preço. */
  spending?: { sats: number; usd?: number }
}

/**
 * O número da home, e só ele: lente dólar/sats, sem L/P. A única ressalva
 * que resta é "sem preço", sobre o valor de hoje, não sobre ganho. Abaixo
 * dele, o cartão "Para gastar" mostra o Lightning à parte — fora do total,
 * porque dinheiro de gasto não é patrimônio guardado.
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

export default function Summary({ total, pricesAt, unpriced, hidden, spending }: Props) {
  const [lens, setLens] = useState<'usd' | 'sats'>('usd')
  const h = (s: string) => hideValue(hidden, s)
  // Cada régua conta na sua: trocar de lente não conta de uma para a outra.
  // Sats é o patrimônio inteiro convertido, todos os ativos, sem seleção.
  const usd = useCounted(total.usd, !hidden)
  const sats = useCounted(total.sats, !hidden)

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
          <HiddenValue />
        ) : (
          <span key={lens} className="lens-enter">
            {unpriced ? (
              // Sem preço, o total não é zero: é "sem preço ainda", nas duas
              // lentes. A ressalva miúda ao lado de "Patrimônio" saiu junto,
              // porque o número grande já diz isso.
              'Sem preço ainda'
            ) : lens === 'usd' ? (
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
      {lens === 'sats' && !unpriced && (
        <div className="tabular flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm">
          <span className="text-muted">{h(fmtUsd(usd))}</span>
        </div>
      )}
      {spending && (
        <div className="mt-2 flex items-center justify-between gap-3 rounded-xl bg-surface px-4 py-3">
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="text-sm font-medium">Para gastar</span>
            <span className="text-xs text-muted">Lightning</span>
          </span>
          <span className="tabular flex min-w-0 flex-col items-end gap-0.5">
            <span className="truncate text-[17px] font-semibold">{h(fmtSats(spending.sats))}</span>
            <span className="truncate text-xs text-muted">
              {spending.usd !== undefined ? h(fmtUsd(spending.usd)) : 'sem preço'}
            </span>
          </span>
        </div>
      )}
    </section>
  )
}
