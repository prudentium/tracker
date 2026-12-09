import { ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { fmtBrl } from '../lib/format'
import { chartDomain, type ChartPoint } from '../lib/portfolio'

interface Props {
  points: ChartPoint[]
  hidden: boolean
}

const shortDate = (d: string) => {
  const [, m, day] = d.split('-')
  return `${day}/${m}`
}

/**
 * Registrado e estimado nunca dividem a mesma linha: o sólido é o que o app
 * registrou em cada dia, o tracejado é as quantidades de hoje a preços
 * passados. `connectNulls` desligado nos dois, então dia sem dado é buraco,
 * não trecho inventado. Snapshot isolado continua visível como ponto.
 */
export default function Chart({ points, hidden }: Props) {
  const hasRecorded = points.some((p) => p.recorded !== null)
  const estimatedCount = points.filter((p) => p.estimated !== null).length
  const hasEstimated = estimatedCount > 0
  const hasData = hasRecorded || hasEstimated

  return (
    <section aria-label="Patrimônio nos últimos 90 dias" className="flex flex-col gap-2">
      <h2 className="section-title">90 dias</h2>
      {hasData && !hidden && (
        <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
          {hasRecorded && (
            <span className="flex items-center gap-1.5">
              <span aria-hidden className="h-0.5 w-5 rounded bg-primary" />
              Registrado
            </span>
          )}
          {hasEstimated && (
            <span className="flex items-center gap-1.5">
              <span aria-hidden className="w-5 border-t-2 border-dashed border-muted" />
              Estimado, quantidades de hoje
            </span>
          )}
        </p>
      )}
      <div className="h-48 w-full">
        {hidden ? (
          // Sem gráfico nenhum no DOM: a forma também conta a história.
          <div className="grid h-full place-items-center rounded-xl border border-dashed border-border text-sm text-muted">
            Valores ocultos
          </div>
        ) : hasData ? (
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={points} margin={{ top: 8, right: 4, bottom: 0, left: 4 }}>
              <XAxis
                dataKey="date"
                tickFormatter={shortDate}
                tick={{ fill: 'var(--color-muted)', fontSize: 11 }}
                axisLine={false}
                tickLine={false}
                minTickGap={40}
              />
              <YAxis hide domain={chartDomain(points)} />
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
                formatter={(v, name) => [fmtBrl(Number(v)), name]}
              />
              <Line
                type="linear"
                dataKey="estimated"
                name="Estimado"
                stroke="var(--color-muted)"
                strokeWidth={1.5}
                strokeDasharray="5 4"
                dot={estimatedCount === 1 ? { r: 3, fill: 'var(--color-muted)', strokeWidth: 0 } : false}
                connectNulls={false}
                isAnimationActive={false}
              />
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
            </ComposedChart>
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
