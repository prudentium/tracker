import { useMemo, useState } from 'react'
import { paddedDomain } from '../lib/chart'
import { fmtAxisDay, fmtAxisMonth, fmtAxisWeekday, fmtPctShort, fmtSats, fmtUsdWhole } from '../lib/format'
import type { OnchainAverage } from '../lib/portfolio'
import { btcPriceWindow, priceChange, type BtcPricePoint } from '../lib/timeline'
import type { Asset, PriceHistory, Prices } from '../lib/types'
import ScrubChart, { type ChartMarker } from './ScrubChart'
import Segmented from './Segmented'

interface Props {
  history?: PriceHistory
  prices?: Prices
  assets: Asset[]
  /** Custo médio on-chain agregado (portfolio.ts); ausente sem custo. */
  average?: OnchainAverage
  hidden: boolean
}

const RANGES = { '1s': 7, '1m': 30, '3m': 90, '1a': 365 } as const
type Range = keyof typeof RANGES
const RANGE_LABEL: Record<Range, string> = { '1s': '1S', '1m': '1M', '3m': '3M', '1a': '1A' }
const RANGE_TICK: Record<Range, (t: number) => string> = {
  '1s': fmtAxisWeekday,
  '1m': fmtAxisDay,
  '3m': fmtAxisDay,
  '1a': fmtAxisMonth,
}

const at = (date: string) => Date.parse(`${date}T12:00:00`)
const fullDay = (date: string) =>
  new Date(at(date)).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short', year: 'numeric' })

/** "médio US$ 42.100", com as mesmas ressalvas do selo de L/P. */
export function averageLabel(a: OnchainAverage): string {
  const tags = [a.estimated && 'est.', a.partial && 'parcial'].filter(Boolean).join(' · ')
  return `médio ${fmtUsdWhole(a.priceUsd)}${tags ? ` ${tags}` : ''}`
}

/**
 * "+8% sobre o médio" ou "5% abaixo do médio": sinal e palavra nunca dizem
 * a mesma coisa duas vezes. É o preço do dia contra o médio de hoje, não o
 * L/P daquele dia — a carteira daquele dia era outra.
 */
export function vsAverage(price: number, average: number): string {
  const pct = price / average - 1
  if (pct === 0) return 'no médio'
  return pct > 0
    ? `${fmtPctShort(pct)} sobre o médio`
    : `${fmtPctShort(Math.abs(pct)).replace('+', '')} abaixo do médio`
}

/** "+10.000 sats", "−2.000 sats", ou os dois: entrada nunca some atrás de saída. */
function moveText(p: BtcPricePoint): string {
  return [p.inSats > 0 && `+${fmtSats(p.inSats)}`, p.outSats > 0 && `-${fmtSats(p.outSats)}`]
    .filter(Boolean)
    .join(' · ')
}

/**
 * Um gráfico só na home: o preço do Bitcoin com as compras marcadas nele.
 *
 * Saiu a alternância Geral/BTC. O patrimônio registrado, com dois registros,
 * era metade da tela vazia e uma rampa que parecia enriquecimento; os
 * degraus de sats eram verdadeiros, mas não mudam na maioria dos dias. A
 * linha do preço muda, e o ponto claro em cada dia em que sats entraram
 * responde se a compra foi bem feita ou no topo. Saída é um anel cinza em
 * volta: a cadeia não sabe se foi venda ou transferência própria, então ela
 * aparece sem fingir compra nem prejuízo. Dados e regras em timeline.ts —
 * série e histórico que já estavam no cofre, zero consulta nova.
 *
 * A tracejada é o custo médio on-chain, quando há custo: a mesma pergunta
 * dos pontos, numa linha só. Ela nunca estica o eixo — fora da faixa do
 * período vira rótulo na borda com seta, senão uma semana viraria reta no
 * topo. A pílula de período mora na linha do título, arrastável como
 * sempre; embaixo do gráfico ela só empurrava o resto da home.
 *
 * Sem intradiário e sem livro de ofertas: preço do dia, variação do período
 * e as tuas marcas. Deslizar o dedo lê o dia; dia sem preço lê isso mesmo.
 * No modo oculto nada disto entra no DOM — as marcas são pessoais, e preço
 * com variação ao lado de saldos mascarados só convida a fazer conta.
 */
export default function Chart({ history, prices, assets, average, hidden }: Props) {
  const [range, setRange] = useState<Range>('1m')
  const [selected, setSelected] = useState<number | null>(null)
  const points = useMemo(
    () =>
      btcPriceWindow(
        history?.btcUsd,
        assets,
        RANGES[range],
        prices ? { usd: prices.btc.usd, at: prices.updatedAt } : undefined,
      ),
    [history, assets, range, prices],
  )
  const change = priceChange(points)
  const chosen = selected === null ? undefined : points[selected]
  const hasMoves = points.some((p) => p.inSats > 0 || p.outSats > 0)
  // Anel da saída primeiro, ponto da entrada por cima: dia com os dois lê os dois.
  const markers: ChartMarker[] = points.flatMap((p, index) =>
    p.price === null
      ? []
      : [
          ...(p.outSats > 0
            ? [{ index, value: p.price, r: 6.5, fill: 'none', stroke: 'var(--color-muted)', strokeWidth: 1.5 }]
            : []),
          ...(p.inSats > 0
            ? [{ index, value: p.price, r: 4, fill: 'var(--color-foreground)', stroke: 'var(--color-background)' }]
            : []),
        ],
  )

  return (
    <section aria-label="Gráfico" className="flex flex-col gap-2">
      {/* Título e período na mesma linha: "Bitcoin" e a pílula inteira cabem
          até em tela estreita, sem encolher alvo de toque nenhum. Sem
          gráfico (oculto ou vazio), sem pílula, como antes. */}
      <div className="flex min-h-11 items-center justify-between gap-3">
        <h2 className="text-[15px] font-semibold">Bitcoin</h2>
        {!hidden && points.length > 0 && (
          <Segmented
            value={range}
            onChange={(v) => {
              setSelected(null)
              setRange(v)
            }}
            label="Período"
            options={[['1s', '1S'], ['1m', '1M'], ['3m', '3M'], ['1a', '1A']]}
          />
        )}
      </div>

      {hidden ? (
        <div className="grid h-48 place-items-center rounded-xl border border-dashed border-border text-sm text-muted">Valores ocultos</div>
      ) : points.length > 0 ? (
        <>
          <div className="tabular flex min-h-11 flex-col justify-center px-1">
            {chosen ? (
              <>
                <p className="text-[17px] font-semibold">
                  {chosen.price !== null ? fmtUsdWhole(chosen.price) : 'Sem preço neste dia'}
                  {moveText(chosen) && <span className="text-primary"> {moveText(chosen)}</span>}
                </p>
                <p className="text-xs text-muted">
                  {fullDay(chosen.date)}
                  {average && chosen.price !== null && ` · ${vsAverage(chosen.price, average.priceUsd)}`}
                </p>
              </>
            ) : change ? (
              <>
                <p className="text-[17px] font-semibold">
                  {fmtUsdWhole(change.last)}{' '}
                  <span className={change.pct >= 0 ? 'text-gain' : 'text-loss'}>
                    {fmtPctShort(change.pct)} em {RANGE_LABEL[range]}
                  </span>
                </p>
                {hasMoves && <p className="text-xs text-muted">Ponto claro, entrada · anel, saída</p>}
              </>
            ) : (
              <p className="text-xs text-muted">Um preço só neste período</p>
            )}
          </div>
          <ScrubChart
            xs={points.map((p) => at(p.date))}
            series={[{ values: points.map((p) => p.price), color: 'var(--color-primary)', fill: 0.08 }]}
            markers={markers}
            reference={average ? { value: average.priceUsd, label: averageLabel(average) } : undefined}
            yDomain={paddedDomain(points.map((p) => p.price))}
            formatTick={RANGE_TICK[range]}
            fadeKey={range}
            selected={selected}
            onSelect={setSelected}
            label="Preço do Bitcoin em dólar, com entradas e saídas on-chain marcadas. Setas escolhem o dia."
            valueText={
              chosen
                ? `${fullDay(chosen.date)}: ${chosen.price !== null ? fmtUsdWhole(chosen.price) : 'sem preço'}${moveText(chosen) ? `, ${moveText(chosen)}` : ''}${average && chosen.price !== null ? `, ${vsAverage(chosen.price, average.priceUsd)}` : ''}`
                : change
                  ? `${fmtUsdWhole(change.last)}, ${fmtPctShort(change.pct)} em ${RANGE_LABEL[range]}${average ? `, ${averageLabel(average)}` : ''}`
                  : 'Nenhum dia escolhido'
            }
          />
        </>
      ) : (
        <div className="grid h-48 place-items-center rounded-xl border border-dashed border-border px-6 text-center">
          <p className="text-sm text-muted">Atualize para ver o preço</p>
        </div>
      )}
    </section>
  )
}
