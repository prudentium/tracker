import { useMemo, useState } from 'react'
import { fmtUsd, fmtSats } from '../lib/format'
import { chartDomain, recordedWindow, type ChartPoint } from '../lib/portfolio'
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
 * Dois gráficos, duas verdades, um gesto — e nenhuma estimativa. BTC
 * on-chain: saldo confirmado exato, em degraus, todo o histórico, porque a
 * rede sabe as datas. Patrimônio: só os registros diários automáticos, um
 * por dia em que o app atualizou inteiro. Curto no começo e crescendo
 * sozinho, sem formulário de movimentações: enquanto há menos de uma semana
 * de registros, a home abre no BTC, que já tem história; o Geral mostra os
 * pontos desde o primeiro, sem fingir linha onde há buraco.
 *
 * Deslizar o dedo escolhe o dia ou o movimento e a leitura acima do gráfico
 * acompanha. Dia sem registro lê isso mesmo, não um valor interpolado. SVG
 * próprio (ver ScrubChart): o Recharts inteiro viajava no bundle por este
 * gráfico.
 */
export default function Chart({ points, assets, hidden }: Props) {
  const timeline = useMemo(() => btcSatsTimeline(assets), [assets])
  const recordCount = points.filter((p) => p.recorded !== null).length
  // História registrada ainda curta: abre no gráfico que já sabe o passado.
  const [view, setView] = useState<'geral' | 'btc'>(() => (timeline.length > 0 && recordCount < 7 ? 'btc' : 'geral'))
  const [btcRange, setBtcRange] = useState<'3m' | '1a' | 'tudo'>('tudo')
  const [geralRange, setGeralRange] = useState<'1m' | '3m'>('3m')
  const [selected, setSelected] = useState<number | null>(null)
  const showBtc = view === 'btc' && timeline.length > 0
  const plotted = recordedWindow(points, geralRange === '1m' ? 30 : 90)
  const plottedCount = plotted.filter((p) => p.recorded !== null).length
  const sats = timelineRange(timeline, btcRange === '3m' ? 90 : btcRange === '1a' ? 365 : undefined)
  const maxSats = Math.max(...sats.map((p) => p.sats), 1)

  const change = <T,>(set: (v: T) => void) => (v: T) => {
    setSelected(null)
    set(v)
  }

  const geralText = (p: ChartPoint) => (p.recorded !== null ? fmtUsd(p.recorded) : 'Sem registro neste dia')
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
      ) : plotted.length > 0 ? (
        <>
          <div className="tabular flex min-h-11 flex-col justify-center px-1">
            {chosen ? (
              <>
                <p className="text-[15px] leading-tight font-semibold">{geralText(chosen)}</p>
                <p className="text-xs text-muted">{fullDay(Date.parse(`${chosen.date}T12:00:00`))}</p>
              </>
            ) : (
              <p className="text-xs text-muted">
                {plottedCount} {plottedCount === 1 ? 'registro' : 'registros'} · um por dia, sozinho
              </p>
            )}
          </div>
          <ScrubChart
            xs={plotted.map((p) => Date.parse(`${p.date}T12:00:00`))}
            series={[{ values: plotted.map((p) => p.recorded), color: 'var(--color-primary)', dots: true, fill: 0.08 }]}
            yDomain={chartDomain(plotted)}
            formatTick={day}
            selected={selected}
            onSelect={setSelected}
            label="Patrimônio registrado dia a dia. Setas escolhem o dia."
            valueText={chosen ? `${fullDay(Date.parse(`${chosen.date}T12:00:00`))}: ${geralText(chosen)}` : 'Nenhum dia escolhido'}
          />
          <div className="flex justify-center">
            <Segmented value={geralRange} onChange={change(setGeralRange)} label="Período" options={[['1m', '1M'], ['3m', '3M']]} />
          </div>
        </>
      ) : (
        <div className="grid h-48 place-items-center rounded-xl border border-dashed border-border px-6 text-center">
          <p className="text-sm text-muted">
            Nenhum registro ainda
            <span className="mt-1 block text-xs">O primeiro nasce na próxima atualização completa.</span>
          </p>
        </div>
      )}
    </section>
  )
}
