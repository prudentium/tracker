import { useMemo, useState } from 'react'
import { Area, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { fmtBrl, fmtSats } from '../lib/format'
import { chartDomain, type ChartPoint } from '../lib/portfolio'
import { btcSatsTimeline, timelineRange } from '../lib/timeline'
import type { Asset } from '../lib/types'
import Segmented from './Segmented'

interface Props {
  points: ChartPoint[]
  assets: Asset[]
  hidden: boolean
}

const shortDate = (d: string) => {
  const [, m, day] = d.split('-')
  return `${day}/${m}`
}
const tickTime = (t: number) => new Date(t).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit' })
const tooltipStyle = {
  contentStyle: { background: 'var(--color-surface-2)', border: '1px solid var(--color-border)', borderRadius: 12, fontSize: 13 },
  labelStyle: { color: 'var(--color-muted)' },
  itemStyle: { color: 'var(--color-foreground)' },
  cursor: { stroke: 'var(--color-border)' },
}

/**
 * Dois gráficos, duas verdades. Geral: estimado com as quantidades de hoje;
 * o registrado só entra com uma semana de registros — antes disso eram
 * pontos soltos (o primeiro, de uma carteira ainda incompleta, longe da
 * linha) esticando o eixo sem dizer nada. BTC on-chain: saldo confirmado
 * exato, em degraus, todo o histórico.
 */
export default function Chart({ points, assets, hidden }: Props) {
  const timeline = useMemo(() => btcSatsTimeline(assets), [assets])
  const [view, setView] = useState<'geral' | 'btc'>('geral')
  const [range, setRange] = useState<'3m' | '1a' | 'tudo'>('tudo')
  const showBtc = view === 'btc' && timeline.length > 0
  const recorded = points.filter((p) => p.recorded !== null)
  const showRecorded = recorded.length >= 7
  const plotted = showRecorded ? points : points.map((p) => ({ ...p, recorded: null }))
  const hasData = plotted.some((p) => p.recorded !== null || p.estimated !== null)
  const sats = timelineRange(timeline, range === '3m' ? 90 : range === '1a' ? 365 : undefined)
  const maxSats = Math.max(...sats.map((p) => p.sats), 1)

  return (
    <section aria-label="Gráfico" className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-[15px] font-semibold">{showBtc ? 'BTC on-chain' : '90 dias'}</h2>
        {timeline.length > 0 && (
          <Segmented value={view} onChange={setView} label="Gráfico" options={[['geral', 'Geral'], ['btc', 'BTC']]} />
        )}
      </div>

      {hidden ? (
        <div className="grid h-48 place-items-center rounded-xl border border-dashed border-border text-sm text-muted">Valores ocultos</div>
      ) : showBtc ? (
        <>
          <div className="flex items-center justify-between gap-3">
            <p className="text-xs text-muted">Saldo confirmado</p>
            <Segmented value={range} onChange={setRange} label="Período" options={[['3m', '3M'], ['1a', '1A'], ['tudo', 'Tudo']]} />
          </div>
          <div className="h-48 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={sats} margin={{ top: 8, right: 4, bottom: 0, left: 4 }}>
                <XAxis dataKey="t" type="number" domain={['dataMin', 'dataMax']} tickFormatter={tickTime} tick={{ fill: 'var(--color-muted)', fontSize: 11 }} axisLine={false} tickLine={false} minTickGap={56} />
                <YAxis hide domain={[0, maxSats * 1.08]} />
                <Tooltip
                  {...tooltipStyle}
                  labelFormatter={(t) => new Date(Number(t)).toLocaleDateString('pt-BR')}
                  formatter={(v, _name, item) => {
                    const d = (item?.payload as { delta?: number })?.delta ?? 0
                    return [fmtSats(Number(v)) + (d ? ` (${d > 0 ? '+' : ''}${fmtSats(d)})` : ''), 'Saldo']
                  }}
                />
                <Area type="stepAfter" dataKey="sats" stroke="none" fill="var(--color-primary)" fillOpacity={0.14} isAnimationActive={false} />
                <Line type="stepAfter" dataKey="sats" name="Saldo" stroke="var(--color-primary)" strokeWidth={2} dot={{ r: 2.5, fill: 'var(--color-primary)', strokeWidth: 0 }} isAnimationActive={false} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </>
      ) : hasData ? (
        <>
          <p className="text-xs text-muted">{showRecorded ? 'Registrado e estimado' : 'Estimado · quantidades de hoje'}</p>
          <div className="h-48 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={plotted} margin={{ top: 8, right: 4, bottom: 0, left: 4 }}>
                <XAxis dataKey="date" tickFormatter={shortDate} tick={{ fill: 'var(--color-muted)', fontSize: 11 }} axisLine={false} tickLine={false} minTickGap={40} />
                <YAxis hide domain={chartDomain(plotted)} />
                <Tooltip {...tooltipStyle} labelFormatter={(l) => shortDate(String(l))} formatter={(v, name) => [fmtBrl(Number(v)), name]} />
                <Area type="linear" dataKey="estimated" name="Estimado" stroke={showRecorded ? 'var(--color-muted)' : 'var(--color-primary)'} strokeWidth={2} strokeDasharray="5 4" fill="var(--color-primary)" fillOpacity={0.08} connectNulls={false} isAnimationActive={false} />
                {showRecorded && (
                <Line
                  type="linear"
                  dataKey="recorded"
                  name="Registrado"
                  stroke="var(--color-primary)"
                  strokeWidth={2}
                  dot={{ r: 2, fill: 'var(--color-primary)', strokeWidth: 0 }}
                  connectNulls={false}
                  isAnimationActive={false}
                />
                )}
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </>
      ) : (
        <div className="grid h-48 place-items-center rounded-xl border border-dashed border-border text-sm text-muted">Sem dados ainda</div>
      )}
    </section>
  )
}
