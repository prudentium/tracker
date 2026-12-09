import { useState } from 'react'
import { HIDDEN, fmtSats } from '../lib/format'
import { monthlyGains, type breakdown } from '../lib/portfolio'
import type { Snapshot } from '../lib/types'

interface Props {
  btcSats: ReturnType<typeof breakdown>['btc']['sats']
  goal?: number
  snapshots: Snapshot[]
  hidden: boolean
  onGoal: (n?: number) => void
}

const month = (m: string) => {
  const [y, mo] = m.split('-')
  return `${mo}/${y.slice(2)}`
}

export default function Goals({ btcSats, goal, snapshots, hidden, onGoal }: Props) {
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const h = (s: string) => (hidden ? HIDDEN : s)
  const gains = monthlyGains(snapshots).slice(-6)
  const pct = goal ? Math.min(1, btcSats / goal) : 0

  function save() {
    // Campo vazio apaga a meta; texto inválido mantém a meta anterior.
    if (!text.trim()) {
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

  return (
    <section aria-label="Meta e acumulado" className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <h2 className="section-title">Meta de sats</h2>
        <button
          type="button"
          onClick={() => {
            setText(goal ? String(goal) : '')
            setError('')
            setEditing(!editing)
          }}
          className="flex h-11 items-center px-3 text-[17px] text-primary"
        >
          {goal ? 'Editar' : 'Definir'}
        </button>
      </div>

      <div className="flex flex-col gap-3 rounded-xl bg-surface p-4">
        {editing && (
          <>
            <div className="flex gap-2">
              <input
                inputMode="numeric"
                value={text}
                onChange={(e) => {
                  setText(e.target.value)
                  setError('')
                }}
                placeholder="Ex.: 1000000"
                aria-label="Meta em sats"
                className="h-12 min-w-0 flex-1 rounded-xl border border-border bg-background px-4 outline-none focus:border-primary"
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
          </>
        )}
        {goal ? (
          <>
            <p className="tabular text-[17px]">
              {h(fmtSats(btcSats))} <span className="text-muted">de {h(fmtSats(goal))}</span>
            </p>
            <div
              className="h-2 overflow-hidden rounded-full bg-surface-2"
              role="progressbar"
              aria-label={hidden ? 'Meta de sats oculta' : 'Meta de sats'}
              aria-valuenow={hidden ? undefined : Math.round(pct * 100)}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <div className="h-full rounded-full bg-primary" style={{ width: `${hidden ? 0 : pct * 100}%` }} />
            </div>
            <p className="tabular text-[13px] text-muted">{hidden ? HIDDEN : `${(pct * 100).toFixed(1).replace('.', ',')}% da meta`}</p>
          </>
        ) : (
          !editing && <p className="text-sm text-muted">Defina uma meta. Conta só bitcoin de verdade: BTC, Lightning e L-BTC.</p>
        )}
      </div>

      <h2 className="section-title mt-4">Acumulado por mês</h2>
      {gains.length === 0 ? (
        <p className="text-sm text-muted">Aparece depois dos primeiros registros diários. Abra o app e atualize.</p>
      ) : (
        <ul className="divide-y divide-border overflow-hidden rounded-xl bg-surface">
          {[...gains].reverse().map((g) => (
            <li key={g.month} className="tabular flex min-h-12 items-center justify-between px-4 text-[17px]">
              <span>{month(g.month)}</span>
              <span className={hidden || g.sats === 0 ? 'text-muted' : g.sats > 0 ? 'text-gain' : 'text-loss'}>
                {h(`${g.sats > 0 ? '+' : ''}${fmtSats(g.sats)}`)}
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="px-1 text-xs text-muted">Conta qualquer mudança no saldo de bitcoin, não só compras. Vale a partir dos registros do app.</p>
    </section>
  )
}
