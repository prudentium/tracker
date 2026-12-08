import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { HIDDEN, fmtBrl } from '../lib/format'
import type { ChartPoint } from '../lib/portfolio'

interface Props {
  points: ChartPoint[]
  hidden: boolean
}

const shortDate = (d: string) => {
  const [, m, day] = d.split('-')
  return `${day}/${m}`
}

export default function Chart({ points, hidden }: Props) {
  const hasData = points.length > 1 && points.some((p) => p.brl > 0)
  const estimated = points.some((p) => p.estimated)

  return (
    <section aria-label="Patrimônio nos últimos 90 dias" className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between">
        <h2 className="font-semibold">90 dias</h2>
        {estimated && hasData && <span className="text-xs text-muted">Dias sem registro são estimados</span>}
      </div>
      <div className="h-48 w-full">
        {hasData ? (
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={points} margin={{ top: 8, right: 0, bottom: 0, left: 0 }}>
              <defs>
                <linearGradient id="fill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--color-primary)" stopOpacity={0.25} />
                  <stop offset="100%" stopColor="var(--color-primary)" stopOpacity={0} />
                </linearGradient>
              </defs>
              <XAxis
                dataKey="date"
                tickFormatter={shortDate}
                tick={{ fill: 'var(--color-muted)', fontSize: 11 }}
                axisLine={false}
                tickLine={false}
                minTickGap={40}
              />
              <YAxis hide domain={['dataMin', 'dataMax']} />
              <Tooltip
                cursor={{ stroke: 'var(--color-border)' }}
                contentStyle={{
                  background: 'var(--color-surface-2)',
                  border: '1px solid var(--color-border)',
                  borderRadius: 12,
                  fontSize: 13,
                }}
                labelStyle={{ color: 'var(--color-muted)' }}
                itemStyle={{ color: 'var(--color-foreground)' }}
                labelFormatter={(l) => shortDate(String(l))}
                formatter={(v) => [hidden ? HIDDEN : fmtBrl(Number(v)), 'Patrimônio']}
              />
              <Area
                type="monotone"
                dataKey="brl"
                stroke="var(--color-primary)"
                strokeWidth={2}
                fill="url(#fill)"
                isAnimationActive={false}
              />
            </AreaChart>
          </ResponsiveContainer>
        ) : (
          <div className="grid h-full place-items-center rounded-xl border border-dashed border-border text-sm text-muted">
            Adicione ativos e atualize para ver o gráfico
          </div>
        )}
      </div>
    </section>
  )
}
