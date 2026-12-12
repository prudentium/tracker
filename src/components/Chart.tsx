import { useMemo, useState } from 'react'
import { paddedDomain } from '../lib/chart'
import { fmtAxisDay, fmtAxisMonth, fmtAxisWeekday, fmtDayShort, fmtPctShort, fmtQty, fmtRange, fmtSats, fmtUsdWhole } from '../lib/format'
import type { BtcAverage } from '../lib/portfolio'
import { btcPriceWindow, btcSatsSeries, priceChange, satsChange, type BtcPricePoint, type SatsPoint } from '../lib/timeline'
import type { Asset, PriceHistory, Prices } from '../lib/types'
import ScrubChart, { type ChartMarker } from './ScrubChart'
import PeriodMenu from './PeriodMenu'
import Segmented from './Segmented'

interface Props {
  history?: PriceHistory
  prices?: Prices
  assets: Asset[]
  /** Médio aprox. de todos os BTC com custo (portfolio.ts); ausente sem custo. */
  average?: BtcAverage
  hidden: boolean
  /** Vista inicial; a home usa sempre o preço (só os testes abrem no sats). */
  initialView?: ChartView
  /** Dia escolhido inicial; só os testes escolhem sem tocar. */
  initialSelected?: number | null
  /** Menu de período aberto; só os testes usam (só os testes abrem o menu sem tocar). */
  periodOpen?: boolean
}

const RANGES = { '1s': 7, '1m': 30, '3m': 90, '1a': 365 } as const
type Range = keyof typeof RANGES
const SATS_RANGES = { ...RANGES, all: 'all' } as const
type SatsRange = keyof typeof SATS_RANGES
type ChartView = 'preco' | 'sats'
const RANGE_TICK: Record<Range, (t: number) => string> = {
  '1s': fmtAxisWeekday,
  '1m': fmtAxisDay,
  '3m': fmtAxisDay,
  '1a': fmtAxisMonth,
}
const SATS_RANGE_TICK: Record<SatsRange, (t: number) => string> = { ...RANGE_TICK, all: fmtAxisMonth }
const PERIOD_OPTIONS: [Range, string][] = [['1s', '1S'], ['1m', '1M'], ['3m', '3M'], ['1a', '1A']]
const SATS_PERIOD_OPTIONS: [SatsRange, string][] = [...PERIOD_OPTIONS, ['all', 'Tudo']]

const at = (date: string) => Date.parse(`${date}T12:00:00`)

/** "médio aprox. US$ 42.100": referência, não preço pago. Sats sem custo conhecido são ditos, não escondidos. */
export function averageLabel(a: BtcAverage): string {
  return `médio aprox. ${fmtUsdWhole(a.priceUsd)}${a.unknownSats > 0 ? ` · ${fmtSats(a.unknownSats)} sem custo` : ''}`
}

/** "+10.000 sats", "−2.000 sats", ou os dois: entrada nunca some atrás de saída. Compra manual ganha a origem no texto. */
function moveText(p: BtcPricePoint): string {
  return [
    p.inSats > 0 && `+${fmtSats(p.inSats)}`,
    p.outSats > 0 && `-${fmtSats(p.outSats)}`,
    p.manualInSats > 0 && `+${fmtSats(p.manualInSats)} · ${p.manualLabel ?? 'manual'}`,
  ]
    .filter(Boolean)
    .join(' · ')
}

/** "+12.000" ou "-12.000", sem a palavra sats: o total da linha já a traz. */
function satsDeltaText(delta: number): string {
  return delta > 0 ? `+${fmtQty(delta, 0)}` : delta < 0 ? `-${fmtQty(-delta, 0)}` : ''
}

/** "+12.000 de 4 dez a 9 dez" ou só o intervalo quando nada mudou no período. */
function satsChangeLabel(delta: number, change: { from: string; to: string }): string {
  const interval = fmtRange(change.from, change.to)
  return delta === 0 ? interval : `${satsDeltaText(delta)} ${interval}`
}

/**
 * Pernas do dia na vista de sats, cada uma separada: um dia de `+10.000
 * −9.000` não pode ler-se como `+1.000`. Transferência ligada ganha o
 * sufixo, própria carteira lê a taxa — nunca compra.
 */
function satsDayText(p: SatsPoint): string {
  const l = p.legs
  return [
    l.inSats > 0 && `+${fmtSats(l.inSats)}`,
    l.linkedInSats > 0 && `+${fmtSats(l.linkedInSats)} · do Liquid`,
    l.outSats > 0 && `-${fmtSats(l.outSats)}`,
    l.lbtcInSats > 0 && `+${fmtSats(l.lbtcInSats)} · L-BTC`,
    l.lbtcOutSats > 0 && `-${fmtSats(l.lbtcOutSats)} · L-BTC`,
    l.own && (l.ownNetSats < 0 ? `própria carteira · -${fmtSats(-l.ownNetSats)}` : 'própria carteira'),
  ]
    .filter(Boolean)
    .join(' · ')
}

/**
 * Um gráfico só na home, em duas vistas no mesmo cartão: o preço do
 * Bitcoin com as compras marcadas nele, e a quantidade total em sats com
 * degraus nos dias de evento. O seletor é troca de vista, não modo: as
 * duas respostas são verdadeiras ao mesmo tempo, lendo o mesmo dado — e
 * a home abre sempre no preço, sem lembrar a escolha (só na sessão,
 * como a lente US$/sats e o período). Cada vista guarda o seu período;
 * "Tudo" só existe no sats, porque a pergunta dele é a história inteira.
 *
 * Vista de preço, como antes: a linha é a série diária BTC/USD que já
 * mora no cofre; saída é um anel branco do mesmo tamanho da entrada,
 * com o interior preenchido com o fundo para a linha não cruzar o
 * buraco — dia com entrada e saída juntas mantém o alvo, anel maior em
 * volta do ponto. A cadeia não sabe se foi venda ou transferência
 * própria, então ela aparece sem fingir compra nem prejuízo — e sem
 * verde/vermelho, que já significam ganho/perda neste app. Compras
 * manuais com data marcam com o mesmo ponto claro; a origem só aparece
 * no texto do dia. A tracejada é o médio aprox. de todos os BTC com
 * custo conhecido, ponderado pelos sats (portfolio.ts): ela nunca
 * estica o eixo — fora da faixa do período vira rótulo na borda com
 * seta, senão uma semana viraria reta no topo. É só referência: sem
 * veredito de "acima/abaixo", sem L/P.
 *
 * Vista de sats: a linha é a soma dos eventos — on-chain confirmado
 * mais compras L-BTC com data, abertura como nível inicial sem degrau.
 * Degraus, sem marcadores: a linha já é os eventos, e um ponto em cima
 * de cada degrau seria sublinhar a própria linha. Transferência quase
 * plana, só a taxa desce; Lightning fora: é para gastar, não patrimônio
 * guardado (e não tem histórico datado). Sem intradiário e sem livro de ofertas nas duas vistas:
 * deslizar o dedo lê o dia; dia sem preço lê isso mesmo, dia sem
 * registro confiável lê isso mesmo. A leitura em cima tem três linhas
 * fixas (total, meio, data) para nada pular ao deslizar: o delta do dia
 * lido vive na linha do meio, e a linha vazia é espaço reservado, não
 * colapso. No modo oculto nada disto entra no
 * DOM — as marcas são pessoais, e preço com variação ao lado de saldos
 * mascarados só convida a fazer conta. A forma da linha de sats vaza
 * informação do mesmo jeito, então o seletor de vista e o de período somem junto.
 */
export default function Chart({ history, prices, assets, average, hidden, initialView = 'preco', initialSelected = null, periodOpen = false }: Props) {
  const [view, setView] = useState<ChartView>(initialView)
  const [priceRange, setPriceRange] = useState<Range>('1m')
  const [satsRange, setSatsRange] = useState<SatsRange>('all')
  const [selected, setSelected] = useState<number | null>(initialSelected)
  const pricePoints = useMemo(
    () =>
      btcPriceWindow(
        history?.btcUsd,
        assets,
        RANGES[priceRange],
        prices ? { usd: prices.btc.usd, at: prices.updatedAt } : undefined,
      ),
    [history, assets, priceRange, prices],
  )
  const sats = useMemo(() => btcSatsSeries(assets, SATS_RANGES[satsRange]), [assets, satsRange])
  // A frase da vista de sats só aparece com Lightning: sem ele, não há
  // diferença para explicar.
  const hasLightning = assets.some((a) => a.kind === 'lightning' && a.quantity > 0)
  // Eixo do "Tudo": mês+ano num intervalo de três semanas repetia
  // "nov 26" três vezes seguidas. Intervalo curto mostra dias ("26 nov");
  // com quatro meses ou mais, mês+ano não repete (ticks a 1/3 do intervalo).
  const satsSpanDays =
    sats.points.length > 1
      ? (at(sats.points[sats.points.length - 1].date) - at(sats.points[0].date)) / 86_400_000
      : 0
  const satsFormatTick = satsRange === 'all' && satsSpanDays < 120 ? fmtAxisDay : SATS_RANGE_TICK[satsRange]
  const priceChangeValue = priceChange(pricePoints)
  const satsChangeValue = satsChange(sats.points)
  const hasAny = pricePoints.length > 0 || sats.points.length > 0
  const priceChosen = view === 'preco' && selected !== null ? pricePoints[selected] : undefined
  const satsChosen = view === 'sats' && selected !== null ? sats.points[selected] : undefined
  // Anel da saída primeiro, ponto da entrada por cima: dia com os dois lê os dois.
  // Compra manual marca com o mesmo ponto claro da entrada on-chain.
  // Cheio = entrou, oco = saiu — a mesma gramática da lista de Movimentos.
  // Saída sozinha tem o mesmo raio da entrada (r 5) e o interior preenchido
  // com o fundo: a linha não cruza o buraco e o anel não lê como um "C"
  // solto. Dia com os dois mantém o alvo — anel maior (r 7) em volta do ponto.
  const markers: ChartMarker[] = pricePoints.flatMap((p, index) => {
    if (p.price === null) return []
    const hasIn = p.inSats > 0 || p.manualInSats > 0
    return [
      ...(p.outSats > 0
        ? [{ index, value: p.price, r: hasIn ? 7 : 5, fill: hasIn ? 'none' : 'var(--color-background)', stroke: 'var(--color-foreground)', strokeWidth: hasIn ? 2.5 : 2 }]
        : []),
      ...(hasIn
        ? [{ index, value: p.price, r: 5, fill: 'var(--color-foreground)', stroke: 'var(--color-background)' }]
        : []),
    ]
  })

  // Leitura em três linhas fixas — total, meio, data — para nada pular
  // ao deslizar o dedo: dia com evento, dia sem evento e sem escolha têm
  // a mesma altura. A linha do meio sempre ocupa o seu espaço (nbsp
  // quando vazia); o delta do dia lido vive nela, nunca junto do total,
  // para não quebrar no meio do rótulo ("L-" / "BTC"). Na vista de sats,
  // a variação do período some quando é igual ao total (início do
  // período em zero): mostrar os dois seria o mesmo número duas vezes —
  // o espaço continua reservado, só fica vazio.
  const satsRedundant = !!satsChangeValue && satsChangeValue.delta === sats.totalNow
  const reading = (() => {
    if (view === 'preco') {
      if (priceChosen) {
        return {
          total: priceChosen.price !== null ? fmtUsdWhole(priceChosen.price) : 'Sem preço neste dia',
          mid: moveText(priceChosen),
          midClass: 'text-primary',
          date: fmtDayShort(priceChosen.date),
        }
      }
      if (priceChangeValue) {
        return {
          total: fmtUsdWhole(priceChangeValue.last),
          mid: `${fmtPctShort(priceChangeValue.pct)} ${fmtRange(priceChangeValue.from, priceChangeValue.to)}`,
          midClass: priceChangeValue.pct >= 0 ? 'text-gain' : 'text-loss',
          date: '',
        }
      }
      const single = pricePoints.map((p) => p.price).find((v): v is number => v !== null)
      return {
        total: single !== undefined ? fmtUsdWhole(single) : 'Sem preço neste período',
        mid: '',
        midClass: '',
        date: 'Um preço só neste período',
      }
    }
    if (satsChosen) {
      return {
        total: satsChosen.total !== null ? fmtSats(satsChosen.total) : 'Sem registro neste dia',
        mid: satsChosen.total !== null ? satsDayText(satsChosen) : '',
        midClass: 'text-primary',
        date: fmtDayShort(satsChosen.date),
      }
    }
    if (satsChangeValue) {
      return {
        total: fmtSats(sats.totalNow),
        mid: satsRedundant ? '' : satsChangeLabel(satsChangeValue.delta, satsChangeValue),
        midClass: '',
        date: '',
      }
    }
    const single = sats.points.map((p) => p.total).find((v): v is number => v !== null)
    return {
      total: single !== undefined ? fmtSats(single) : 'Sem total neste período',
      mid: '',
      midClass: '',
      date: 'Um total só neste período',
    }
  })()

  return (
    <section aria-label="Gráfico" className="flex flex-col gap-2">
      {/* Título e vista na mesma linha: "Bitcoin" e o seletor cabem até em
          tela estreita, sem encolher alvo de toque nenhum. Sem gráfico
          (oculto ou vazio), sem seletor, como a pílula antes. */}
      <div className="flex min-h-11 items-center justify-between gap-3">
        <h2 className="text-[15px] font-semibold">Bitcoin</h2>
        {!hidden && hasAny && (
          <Segmented
            value={view}
            onChange={(v) => {
              setSelected(null)
              setView(v)
            }}
            label="Vista do gráfico"
            options={[['preco', 'Preço'], ['sats', 'Sats']]}
          />
        )}
      </div>

      {hidden ? (
        <div className="grid h-48 place-items-center rounded-xl border border-dashed border-border text-sm text-muted">Valores ocultos</div>
      ) : (view === 'preco' ? pricePoints.length > 0 : sats.points.length > 0) ? (
        <>
          {/* Leitura e período na mesma linha: a vista é a pergunta maior
              ("o quê?"), o período é a menor ("quanto tempo?"). A leitura
              tem três linhas fixas (total, meio, data), cada uma com
              `truncate` para nunca quebrar: o delta do dia lido vive na
              linha do meio, e a linha vazia é um nbsp, não um colapso —
              o gráfico e o botão de período nunca mudam de lugar. */}
          <div className="flex min-h-11 items-center justify-between gap-3">
            <div className="tabular flex min-w-0 flex-1 flex-col justify-center px-1">
              <p className="truncate text-[17px] font-semibold">{reading.total}</p>
              <p className={['truncate text-[17px] font-semibold', reading.midClass].filter(Boolean).join(' ')}>{reading.mid || '\u00A0'}</p>
              <p className="truncate text-xs text-muted">{reading.date || '\u00A0'}</p>
            </div>
            <PeriodMenu
              value={view === 'preco' ? priceRange : satsRange}
              onChange={(v) => {
                setSelected(null)
                if (view === 'preco') setPriceRange(v as Range)
                else setSatsRange(v as SatsRange)
              }}
              label="Período"
              options={view === 'preco' ? PERIOD_OPTIONS : SATS_PERIOD_OPTIONS}
              defaultOpen={periodOpen}
            />
          </div>
          <ScrubChart
            xs={(view === 'preco' ? pricePoints : sats.points).map((p) => at(p.date))}
            series={
              view === 'preco'
                ? [{ values: pricePoints.map((p) => p.price), color: 'var(--color-primary)', fill: 0.08 }]
                : [{ values: sats.points.map((p) => p.total), color: 'var(--color-primary)', fill: 0.08, step: true }]
            }
            markers={view === 'preco' ? markers : undefined}
            reference={view === 'preco' && average ? { value: average.priceUsd, label: averageLabel(average) } : undefined}
            yDomain={paddedDomain(view === 'preco' ? pricePoints.map((p) => p.price) : sats.points.map((p) => p.total))}
            formatTick={view === 'preco' ? RANGE_TICK[priceRange] : satsFormatTick}
            fadeKey={view === 'preco' ? `preco-${priceRange}` : `sats-${satsRange}`}
            selected={selected}
            onSelect={setSelected}
            label={
              view === 'preco'
                ? 'Preço do Bitcoin em dólar, com entradas, saídas e compras manuais marcadas. Setas escolhem o dia.'
                : 'Total de sats em Bitcoin ao longo do tempo, com degraus nos dias de compra e transferência. Setas escolhem o dia.'
            }
            valueText={
              view === 'preco'
                ? priceChosen
                  ? `${fmtDayShort(priceChosen.date)}: ${priceChosen.price !== null ? fmtUsdWhole(priceChosen.price) : 'sem preço'}${moveText(priceChosen) ? `, ${moveText(priceChosen)}` : ''}`
                  : priceChangeValue
                    ? `${fmtUsdWhole(priceChangeValue.last)}, ${fmtPctShort(priceChangeValue.pct)} ${fmtRange(priceChangeValue.from, priceChangeValue.to)}`
                    : 'Nenhum dia escolhido'
                : satsChosen
                  ? satsChosen.total !== null
                    ? `${fmtDayShort(satsChosen.date)}: ${fmtSats(satsChosen.total)}${satsDayText(satsChosen) ? `, ${satsDayText(satsChosen)}` : ''}`
                    : `${fmtDayShort(satsChosen.date)}: sem registro`
                  : satsChangeValue
                    ? satsRedundant
                      ? `${fmtSats(sats.totalNow)}`
                      : `${fmtSats(sats.totalNow)}, ${satsChangeLabel(satsChangeValue.delta, satsChangeValue)}`
                    : 'Nenhum dia escolhido'
            }
          />
          {view === 'sats' && hasLightning && (
            <p className="px-1 text-xs text-muted">Só on-chain e L-BTC. Lightning fica fora: é para gastar.</p>
          )}
          {view === 'sats' && sats.unlinkedLiquid && (
            <p className="px-1 text-xs text-muted">
              Transferência do Liquid por marcar — o total pode contar os sats duas vezes.
            </p>
          )}
          {view === 'sats' && sats.partial && (
            <p className="px-1 text-xs text-muted">
              Ainda faltam movimentos antigos — atualize para continuar.
            </p>
          )}
        </>
      ) : (
        <div className="grid h-48 place-items-center rounded-xl border border-dashed border-border px-6 text-center">
          <p className="text-sm text-muted">{view === 'preco' ? 'Atualize para ver o preço' : 'Sem eventos com data'}</p>
        </div>
      )}
    </section>
  )
}
