import { useMemo, useState } from 'react'
import { ChevronLeft } from 'lucide-react'
import { fmtDay, fmtSats, fmtUsd, toLocalDate } from '../lib/format'
import { onchainSnapshotAt } from '../lib/timeline'
import type { Asset, PriceHistory } from '../lib/types'
import { DayField } from './AssetForm'

interface Props {
  assets: Asset[]
  history?: PriceHistory
  /** USDC de hoje em US$, fora do número; ausente sem USDC ou sem preço. */
  usdcUsd?: number
  hidden: boolean
  onBack: () => void
  onToday: () => void
  /** Só para testes: o dia inicial, no lugar de ontem. */
  initialDate?: string
}

const fullDay = (date: string) =>
  new Date(`${date}T12:00:00`).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short', year: 'numeric' })
const yesterday = (now = new Date()) => toLocalDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1))

/** Mensagem do estado sem número; ausente quando há número. */
const emptyMessage = (state: string): string | undefined => {
  if (state === 'before-coverage') return 'Ainda faltam movimentos antigos — atualize para continuar.'
  if (state === 'no-series') return 'Atualize para buscar os preços.'
  if (state === 'no-data') return 'Sem registros ainda'
  return undefined
}

/**
 * O patrimônio on-chain numa data passada, dentro do Acúmulo. Só BTC
 * on-chain confirmado vezes o preço do dia da série guardada — USDC,
 * L-BTC, Lightning e DePix ficam fora do número, porque o app não guarda
 * o passado deles. O USDC de hoje aparece à parte, fora do total. Nada de
 * gráfico novo, L/P, CSV ou exportar: um campo e um resultado.
 */
export default function Snapshot({ assets, history, usdcUsd, hidden, onBack, onToday, initialDate }: Props) {
  const [date, setDate] = useState(initialDate ?? yesterday())
  const snap = useMemo(() => onchainSnapshotAt(assets, history?.btcUsd, date), [assets, history, date])
  const max = yesterday()

  return (
    <section aria-labelledby="snapshot-title" className="flex flex-col gap-5">
      <button
        type="button"
        onClick={onBack}
        className="-ml-2 flex h-11 items-center gap-0.5 self-start pr-3 text-[17px] text-primary"
      >
        <ChevronLeft className="size-5" aria-hidden />
        Acúmulo
      </button>

      {hidden ? (
        <div className="grid h-36 place-items-center rounded-xl border border-dashed border-border text-sm text-muted">Valores ocultos</div>
      ) : (
        <>
          <h2 id="snapshot-title" className="px-1 text-[28px] leading-tight font-semibold tracking-tight">
            Patrimônio numa data
          </h2>

          <DayField
            label="Dia"
            value={date}
            hint="Escolha um dia até ontem."
            hintChosen={
              snap.firstCovered
                ? `A partir de ${fmtDay(snap.firstCovered)}, quando o histórico começa.`
                : 'Só BTC on-chain confirmado.'
            }
            max={max}
            min={snap.firstCovered}
            onChange={setDate}
          />

          {snap.sats === null ? (
            <p className="px-1 text-sm text-muted">{emptyMessage(snap.state)}</p>
          ) : (
            <>
              {/* Três linhas fixas (total, data, nota), como o gráfico: nada
                  pula de lugar ao trocar de data. */}
              <div className="tabular flex min-w-0 flex-col justify-center px-1" aria-live="polite">
                <p className="truncate text-[clamp(2.25rem,11vw,2.75rem)] leading-[1.05] font-semibold tracking-[-0.02em]">
                  {snap.usd !== null ? (
                    <>
                      <span className="text-[0.58em] font-medium text-muted">US$ </span>
                      {fmtUsd(snap.usd).replace(/^US\$\s*/, '')}
                    </>
                  ) : (
                    <>
                      {fmtSats(snap.sats).replace(/ sats$/, '')}
                      <span className="text-[0.58em] font-medium text-muted"> sats</span>
                    </>
                  )}
                </p>
                <p className="truncate text-[15px] text-muted">{fullDay(date)}</p>
                <p className="truncate text-xs text-muted">
                  {snap.state === 'no-price' ? 'sem preço' : snap.priceDate ? `Preço de ${fmtDay(snap.priceDate)}` : ' '}
                </p>
              </div>

              <div className={`grid overflow-hidden rounded-2xl bg-surface ${usdcUsd === undefined ? 'grid-cols-1' : 'grid-cols-2 divide-x divide-border'}`}>
                <div className="flex min-w-0 flex-col gap-0.5 px-4 py-3">
                  <span className="flex items-center gap-1.5 text-xs text-muted">
                    <span aria-hidden className="size-2 rounded-full bg-primary" />
                    Bitcoin
                  </span>
                  <span className="tabular truncate text-[17px] font-semibold">{fmtSats(snap.sats)}</span>
                  <span className="tabular truncate text-xs text-muted">{snap.usd !== null ? fmtUsd(snap.usd) : 'sem preço'}</span>
                </div>
                {usdcUsd !== undefined && (
                  <div className="flex min-w-0 flex-col gap-0.5 px-4 py-3">
                    <span className="flex items-center gap-1.5 text-xs text-muted">
                      <span aria-hidden className="size-2 rounded-full bg-[#2775ca]" />
                      USDC · hoje
                    </span>
                    <span className="tabular truncate text-[17px] font-semibold">{fmtUsd(usdcUsd)}</span>
                    <span className="tabular truncate text-xs text-muted">fora do total</span>
                  </div>
                )}
              </div>

              {snap.unlinkedLiquid && (
                <p className="px-1 text-xs text-muted">
                  Transferência do Liquid por marcar — este número pode contar os sats duas vezes.
                </p>
              )}
            </>
          )}

          <div className="flex flex-col gap-0.5 px-1 text-xs text-muted">
            <p>Só BTC on-chain · aprox.</p>
            <p>Manual só no total de hoje.</p>
            <p>Preço de mercado do dia, não o que você pagou.</p>
            <p>Os números refletem o que o app sabe hoje — corrigir um evento muda o passado aqui também.</p>
            <p>Não é documento fiscal. Não use para imposto.</p>
          </div>

          <button type="button" onClick={onToday} className="h-11 self-start px-1 text-[17px] text-primary">
            Ver hoje
          </button>
        </>
      )}
    </section>
  )
}
