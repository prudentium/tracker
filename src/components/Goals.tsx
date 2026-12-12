import { useState } from 'react'
import { Calendar, ChevronRight } from 'lucide-react'
import { accumulationMonths, recentPace, satsRecords } from '../lib/accumulation'
import { paddedDomain } from '../lib/chart'
import { fmtDayShort, fmtSats, hideValue } from '../lib/format'
import type { breakdown } from '../lib/portfolio'
import type { Snapshot } from '../lib/types'
import HiddenValue from './HiddenValue'
import ScrubChart from './ScrubChart'

interface Props {
  btcSats: ReturnType<typeof breakdown>['btc']['sats']
  goal?: number
  snapshots: Snapshot[]
  hidden: boolean
  /** Há Lightning com saldo: o Acúmulo diz que ele fica fora. */
  hasLightning?: boolean
  onGoal: (n?: number) => void
  onSnapshot: () => void
  /** Editor aberto ao nascer; só os testes abrem sem tocar. */
  initialEditing?: boolean
  /** Confirmação de apagar ao nascer; só os testes a mostram sem tocar. */
  initialConfirmDelete?: boolean
}

/** Abrir o editor sem revelar a meta quando oculta: campo vazio, sem pré-preenchimento. */
export function goalEditText(goal: number | undefined, hidden: boolean): string {
  return hidden || !goal ? '' : String(goal)
}

const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']
const monthLabel = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1]}/${m.slice(2, 4)}`
const signed = (v: number) => `${v > 0 ? '+' : ''}${fmtSats(v)}`
const PLOT = 112

/**
 * A aba do hábito: meta, meses em barras e a linha dos sats registrados.
 * Tudo sai dos registros diários que já estão no cofre — nenhuma consulta
 * nova. Mês sem registro não é zero, ritmo é o que houve (nunca previsão)
 * e a linha só aparece com uma semana de registros, pela mesma razão do
 * gráfico da Carteira: os primeiros pontos podem ser de carteira incompleta.
 * O mês corrente diz até que dia a variação vai, e o % da meta diz de
 * quando é o saldo (último registro). Mês sem composição diz "sem detalhe
 * por carteira" em vez de inventar acúmulo. Lightning é para gastar: não
 * conta para a meta nem para o Acúmulo.
 */
export default function Goals({ btcSats, goal, snapshots, hidden, hasLightning, onGoal, onSnapshot, initialEditing = false, initialConfirmDelete = false }: Props) {
  const [editing, setEditing] = useState(initialEditing)
  const [text, setText] = useState(initialEditing ? goalEditText(goal, hidden) : '')
  const [error, setError] = useState('')
  // Apagar pede confirmação na mesma tela: campo vazio apagava a meta sem dizer nada.
  const [confirmDelete, setConfirmDelete] = useState(initialConfirmDelete)
  const [monthIndex, setMonthIndex] = useState<number | null>(null)
  const [recordIndex, setRecordIndex] = useState<number | null>(null)
  const h = (s: string) => hideValue(hidden, s)
  const months = accumulationMonths(snapshots)
  const records = satsRecords(snapshots)
  const pace = recentPace(snapshots)
  const pct = goal ? Math.min(1, btcSats / goal) : 0
  const missing = goal ? goal - btcSats : 0
  // De quando é o saldo do %: o último registro é a última vez que o
  // saldo foi confirmado (atualização completa ou edição manual).
  const lastRecord = records.at(-1)
  // Até que dia vai a variação do mês corrente: o último registro do mês,
  // não hoje — o mês está no meio e o delta só cobre o registrado.
  const currentMonth = months.at(-1)?.month
  const lastCurrentRecord = currentMonth ? records.filter((r) => r.date.startsWith(currentMonth)).at(-1) : undefined

  const values = months.map((m) => m.sats).filter((v): v is number => v !== null)
  const maxPos = Math.max(0, ...values)
  const maxNeg = Math.abs(Math.min(0, ...values))
  const total = maxPos + maxNeg || 1
  const zeroY = (maxPos / total) * PLOT
  const lastRecorded = months.reduce((acc, m, i) => (m.sats === null ? acc : i), months.length - 1)
  const chosenMonth = months[monthIndex ?? lastRecorded]
  const chosenRecord = recordIndex === null ? undefined : records[recordIndex]

  function save() {
    // Campo vazio com meta apaga — mas só depois de confirmar, na tela.
    if (!text.trim()) {
      if (goal) {
        setConfirmDelete(true)
        return
      }
      onGoal(undefined)
      setError('')
      setEditing(false)
      return
    }
    const n = Math.round(Number(text.replace(/\./g, '').replace(',', '.')))
    if (!Number.isFinite(n) || n <= 0) {
      setError('Informe uma meta em sats maior que zero.')
      return
    }
    onGoal(n)
    setError('')
    setEditing(false)
  }

  const monthText = (m: (typeof months)[number]) =>
    m.unattributed
      ? 'sem detalhe por carteira'
      : m.sats === null
        ? 'Sem registro'
        : signed(m.sats) +
          (m.partial ? ' · do primeiro registro' : m.gap ? ' · inclui meses sem registro' : '') +
          (m.current && lastCurrentRecord ? ` · até dia ${Number(lastCurrentRecord.date.slice(8, 10))}` : '')

  return (
    <section aria-label="Meta e acumulado" className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <h2 className="px-1 text-[15px] font-semibold">Meta de sats</h2>
        <button
          type="button"
          onClick={() => {
            setText(goalEditText(goal, hidden))
            setError('')
            setConfirmDelete(false)
            setEditing(!editing)
          }}
          className="flex h-11 items-center px-3 text-[17px] text-primary"
        >
          {goal ? 'Editar' : 'Definir'}
        </button>
      </div>
      {hasLightning && (
        <p className="px-1 text-xs text-muted">Acúmulo só conta o guardado. Lightning é para gastar.</p>
      )}

      <div className="flex flex-col gap-3 rounded-xl bg-surface p-4">
        {editing && (
          <>
            <div className="flex gap-2">
              <input
                autoComplete="off"
                inputMode="numeric"
                value={text}
                onChange={(e) => {
                  setText(e.target.value)
                  setError('')
                }}
                placeholder="Ex.: 1000000"
                aria-label="Meta em sats"
                className="field min-w-0 flex-1 bg-background"
              />
              <button type="button" onClick={save} className="h-12 rounded-xl bg-primary px-4 font-medium text-primary-foreground">
                Salvar
              </button>
            </div>
            {error && (
              <p role="alert" className="text-sm text-loss">
                {error}
              </p>
            )}
            {confirmDelete && goal && (
              <div className="flex flex-col gap-2 rounded-xl bg-surface-2 p-3">
                <p className="text-sm">Apagar a meta de {h(fmtSats(goal))}?</p>
                <div className="flex gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      onGoal(undefined)
                      setConfirmDelete(false)
                      setError('')
                      setEditing(false)
                    }}
                    className="h-11 flex-1 rounded-xl bg-loss text-sm font-medium text-white"
                  >
                    Apagar meta
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(false)}
                    className="h-11 flex-1 rounded-xl border border-border text-sm"
                  >
                    Cancelar
                  </button>
                </div>
              </div>
            )}
          </>
        )}
        {goal ? (
          <>
            <div className="tabular flex items-baseline justify-between gap-3">
              <p className="text-[28px] leading-none font-semibold tracking-tight">
                {hidden ? <HiddenValue /> : `${(pct * 100).toFixed(2).replace('.', ',')}%`}
              </p>
              <p className="text-right text-[13px] text-muted">
                {h(fmtSats(btcSats))} de {h(fmtSats(goal))}
              </p>
            </div>
            <div
              className="h-3 overflow-hidden rounded-full bg-surface-2"
              role="progressbar"
              aria-label={hidden ? 'Meta de sats oculta' : 'Meta de sats'}
              aria-valuenow={hidden ? undefined : Math.round(pct * 100)}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <div className="goal-fill h-full w-full rounded-full bg-primary" style={{ transform: `scaleX(${hidden ? 0 : pct})` }} />
            </div>
            {!hidden && (
              <p className="tabular text-[13px] text-muted">
                {missing > 0 ? `Faltam ${fmtSats(missing)}` : 'Meta atingida'}
                {pace && ` · ${signed(pace.sats)} em ${pace.days} dias até ${fmtDayShort(pace.to)}`}
                {lastRecord && ` · saldo de ${fmtDayShort(lastRecord.date)}`}
              </p>
            )}
          </>
        ) : (
          !editing && <p className="text-sm text-muted">Só o guardado: BTC on-chain e L-BTC.</p>
        )}
      </div>

      <h2 className="mt-4 px-1 text-[15px] font-semibold">Por mês</h2>
      {hidden ? (
        <div className="grid h-36 place-items-center rounded-xl border border-dashed border-border text-sm text-muted">Valores ocultos</div>
      ) : months.length === 0 ? (
        <p className="px-1 text-sm text-muted">Aparece depois dos primeiros registros diários.</p>
      ) : (
        <div className="rounded-xl bg-surface p-4">
          {chosenMonth && (
            <p className="tabular min-h-6 text-[15px]">
              <span className="font-semibold">{monthLabel(chosenMonth.month)}</span>{' '}
              <span className={chosenMonth.sats === null || chosenMonth.sats === 0 ? 'text-muted' : chosenMonth.sats > 0 ? 'text-gain' : 'text-loss'}>
                {monthText(chosenMonth)}
              </span>
            </p>
          )}
          <div className="relative mt-2 grid grid-cols-6" style={{ height: PLOT + 24 }}>
            <span aria-hidden className="absolute inset-x-0 border-t border-border" style={{ top: zeroY }} />
            {months.map((m, i) => {
              const barHeight = m.sats ? Math.max(3, (Math.abs(m.sats) / total) * PLOT) : 3
              return (
                <button
                  key={m.month}
                  type="button"
                  aria-pressed={chosenMonth?.month === m.month}
                  aria-label={`${monthLabel(m.month)}: ${monthText(m)}`}
                  onClick={() => setMonthIndex(i)}
                  className={`relative min-h-11 rounded-lg ${chosenMonth?.month === m.month ? 'bg-white/5' : ''}`}
                >
                  {m.sats === null ? (
                    <span
                      aria-hidden
                      className="absolute left-1/2 w-5 -translate-x-1/2 border-t-2 border-dashed border-muted/60"
                      style={{ top: zeroY - 1 }}
                    />
                  ) : (
                    <span
                      aria-hidden
                      className={`absolute left-1/2 w-5 -translate-x-1/2 rounded-[4px] ${
                        m.sats === 0 ? 'bg-muted' : m.sats > 0 ? (m.current ? 'bg-primary' : 'bg-primary/50') : 'bg-loss/80'
                      }`}
                      style={{ height: barHeight, top: m.sats >= 0 ? zeroY - barHeight : zeroY }}
                    />
                  )}
                  <span className={`absolute inset-x-0 bottom-0 text-[11px] ${m.current ? 'font-semibold' : 'text-muted'}`}>
                    {MONTHS[Number(m.month.slice(5, 7)) - 1]}
                  </span>
                </button>
              )
            })}
          </div>
        </div>
      )}

      {!hidden && records.length >= 7 && (
        <>
          <h2 className="mt-4 px-1 text-[15px] font-semibold">Sats registrados</h2>
          <div className="tabular flex min-h-11 flex-col justify-center px-1">
            {chosenRecord ? (
              <>
                <p className="text-[17px] font-semibold">{fmtSats(chosenRecord.sats)}</p>
                <p className="text-xs text-muted">{fmtDayShort(chosenRecord.date)}</p>
              </>
            ) : (
              <p className="text-xs text-muted">Um ponto por registro · deslize para ler</p>
            )}
          </div>
          <ScrubChart
            xs={records.map((r) => Date.parse(`${r.date}T12:00:00`))}
            series={[{ values: records.map((r) => r.sats), color: 'var(--color-primary)', dots: true, fill: 0.1 }]}
            yDomain={paddedDomain(records.map((r) => r.sats))}
            formatTick={(t) => new Date(t).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })}
            selected={recordIndex}
            onSelect={setRecordIndex}
            label="Sats de bitcoin por registro diário. Setas escolhem o registro."
            valueText={chosenRecord ? `${fmtDayShort(chosenRecord.date)}: ${fmtSats(chosenRecord.sats)}` : 'Nenhum registro escolhido'}
            height={160}
          />
        </>
      )}

      {/* Linha estática, como o botão Editar da meta: continua visível com
          saldos ocultos, porque o rótulo não revela nada. */}
      <button
        type="button"
        onClick={onSnapshot}
        className="mt-4 flex h-12 items-center gap-3 rounded-xl bg-surface px-4 text-left text-sm active:bg-surface-2"
      >
        <Calendar className="size-4 text-muted" aria-hidden />
        <span className="flex-1">Patrimônio numa data</span>
        <ChevronRight className="size-4 text-muted" aria-hidden />
      </button>
    </section>
  )
}
