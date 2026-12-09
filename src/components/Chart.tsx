import { useMemo, useState } from 'react'
import { fmtUsd, fmtSats } from '../lib/format'
import { chartDomain, type ChartPoint } from '../lib/portfolio'
import { btcSatsTimeline, timelineRange } from '../lib/timeline'
import type { Asset } from '../lib/types'
import ScrubChart from './ScrubChart'
import Segmented from './Segmented'

interface Props {
  points: ChartPoint[]
  assets: Asset[]
  hidden: boolean
}

const day = (t: number) => new Date(t).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })
const dayYear = (t: number) =>
  new Date(t).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit' })
const fullDay = (t: number) => new Date(t).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short', year: 'numeric' })
const signedSats = (v: number) => `${v > 0 ? '+' : ''}${fmtSats(v)}`

/**
 * Dois gráficos, duas verdades, um gesto. Geral: estimado com as quantidades
 * de hoje; o registrado só entra com uma semana de registros — antes disso
 * eram pontos soltos (o primeiro, de uma carteira ainda incompleta, longe
 * da linha) esticando o eixo sem dizer nada. BTC on-chain: saldo confirmado
 * exato, em degraus, todo o histórico.
 *
 * Deslizar o dedo escolhe o dia ou o movimento e a leitura acima do gráfico
 * acompanha, sempre nomeando o que é registrado e o que é estimado. Dia sem
 * dado lê "sem dado", não um valor interpolado. SVG próprio (ver
 * ScrubChart): o Recharts inteiro viajava no bundle por este gráfico.
 */
export default function Chart({ points, assets, hidden }: Props) {
  const timeline = useMemo(() => btcSatsTimeline(assets), [assets])
  const [view, setView] = useState<'geral' | 'btc'>('geral')
  const [btcRange, setBtcRange] = useState<'3m' | '1a' | 'tudo'>('tudo')
  const [geralRange, setGeralRange] = useState<'1m' | '3m'>('3m')
  const [selected, setSelected] = useState<number | null>(null)
  const showBtc = view === 'btc' && timeline.length > 0
  const showRecorded = points.filter((p) => p.recorded !== null).length >= 7
  const plotted = (showRecorded ? points : points.map((p) => ({ ...p, recorded: null }))).slice(
    geralRange === '1m' ? -30 : -90,
  )
  const hasData = plotted.some((p) => p.recorded !== null || p.estimated !== null)
  const sats = timelineRange(timeline, btcRange === '3m' ? 90 : btcRange === '1a' ? 365 : undefined)
  const maxSats = Math.max(...sats.map((p) => p.sats), 1)

  const change = <T,>(set: (v: T) => void) => (v: T) => {
    setSelected(null)
    set(v)
  }

  const geralText = (p: ChartPoint) => {
    const parts = [
      p.recorded !== null ? `Registrado ${fmtUsd(p.recorded)}` : undefined,
      p.estimated !== null ? `Estimado ${fmtUsd(p.estimated)}` : undefined,
    ].filter(Boolean)
    return parts.length ? parts.join(' · ') : 'Sem dado neste dia'
  }
  const chosen = selected === null ? undefined : plotted[selected]
  const movement = selected === null ? undefined : sats[selected]

  return (
    <section aria-label="Gráfico" className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-[15px] font-semibold">{showBtc ? 'BTC on-chain' : 'Patrimônio'}</h2>
        {timeline.length > 0 && (
          <Segmented value={view} onChange={change(setView)} label="Gráfico" options={[['geral', 'Geral'], ['btc', 'BTC']]} />
        )}
      </div>

      {hidden ? (
        <div className="grid h-48 place-items-center rounded-xl border border-dashed border-border text-sm text-muted">Valores ocultos</div>
      ) : showBtc ? (
        <>
          <div className="tabular flex min-h-11 flex-col justify-center px-1">
            {movement ? (
              <>
                <p className="text-[17px] font-semibold">
                  {fmtSats(movement.sats)}
                  {movement.delta !== 0 && (
                    <span className={movement.delta > 0 ? 'text-gain' : 'text-loss'}> {signedSats(movement.delta)}</span>
                  )}
                </p>
                <p className="text-xs text-muted">{fullDay(movement.t)}</p>
              </>
            ) : (
              <p className="text-xs text-muted">Saldo confirmado · deslize para ver os movimentos</p>
            )}
          </div>
          <ScrubChart
            xs={sats.map((p) => p.t)}
            series={[{ values: sats.map((p) => p.sats), color: 'var(--color-primary)', step: true, dots: true, fill: 0.14 }]}
            yDomain={[0, maxSats * 1.08]}
            formatTick={sats.length && sats[sats.length - 1].t - sats[0].t > 400 * 864e5 ? dayYear : day}
            selected={selected}
            onSelect={setSelected}
            label="Saldo confirmado de BTC on-chain. Setas escolhem o movimento."
            valueText={
              movement
                ? `${fullDay(movement.t)}: ${fmtSats(movement.sats)}${movement.delta ? `, movimento de ${signedSats(movement.delta)}` : ''}`
                : `Saldo atual ${fmtSats(sats.at(-1)?.sats ?? 0)}`
            }
          />
          <div className="flex justify-center">
            <Segmented value={btcRange} onChange={change(setBtcRange)} label="Período" options={[['3m', '3M'], ['1a', '1A'], ['tudo', 'Tudo']]} />
          </div>
        </>
      ) : hasData ? (
        <>
          <div className="tabular flex min-h-11 flex-col justify-center px-1">
            {chosen ? (
              <>
                <p className="text-[15px] leading-tight font-semibold">{geralText(chosen)}</p>
                <p className="text-xs text-muted">{fullDay(Date.parse(`${chosen.date}T12:00:00`))}</p>
              </>
            ) : (
              <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-muted">
                {showRecorded && (
                  <span className="flex items-center gap-1.5">
                    <span aria-hidden className="h-0.5 w-4 rounded bg-primary" /> Registrado
                  </span>
                )}
                <span className="flex items-center gap-1.5">
                  <span aria-hidden className={`w-4 border-t-2 border-dashed ${showRecorded ? 'border-muted' : 'border-primary'}`} />
                  Estimado · saldo de hoje a preços antigos
                </span>
              </p>
            )}
          </div>
          <ScrubChart
            xs={plotted.map((p) => Date.parse(`${p.date}T12:00:00`))}
            series={[
              {
                values: plotted.map((p) => p.estimated),
                color: showRecorded ? 'var(--color-muted)' : 'var(--color-primary)',
                dashed: true,
                fill: 0.08,
                fillColor: 'var(--color-primary)',
              },
              ...(showRecorded
                ? [{ values: plotted.map((p) => p.recorded), color: 'var(--color-primary)', dots: true }]
                : []),
            ]}
            yDomain={chartDomain(plotted)}
            formatTick={day}
            selected={selected}
            onSelect={setSelected}
            label="Patrimônio registrado e estimado. Setas escolhem o dia."
            valueText={chosen ? `${fullDay(Date.parse(`${chosen.date}T12:00:00`))}: ${geralText(chosen)}` : 'Nenhum dia escolhido'}
          />
          <div className="flex justify-center">
            <Segmented value={geralRange} onChange={change(setGeralRange)} label="Período" options={[['1m', '1M'], ['3m', '3M']]} />
          </div>
        </>
      ) : (
        <div className="grid h-48 place-items-center rounded-xl border border-dashed border-border text-sm text-muted">Sem dados ainda</div>
      )}
    </section>
  )
}
