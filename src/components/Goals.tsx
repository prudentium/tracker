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
  const h = (s: string) => (hidden ? HIDDEN : s)
  const gains = monthlyGains(snapshots).slice(-6)
  const pct = goal ? Math.min(1, btcSats / goal) : 0

  function save() {
    const n = Math.round(Number(text.replace(/\./g, '').replace(',', '.')))
    onGoal(Number.isFinite(n) && n > 0 ? n : undefined)
    setEditing(false)
  }

  return (
    <section aria-label="Meta e acumulado" className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-4">
      <div className="flex items-center justify-between">
        <h2 className="text-sm text-muted">Meta de sats</h2>
        <button
          type="button"
          onClick={() => {
            setText(goal ? String(goal) : '')
            setEditing(!editing)
          }}
          className="min-h-11 px-2 text-sm text-primary"
        >
          {goal ? 'Editar' : 'Definir'}
        </button>
      </div>

      {editing && (
        <div className="flex gap-2">
          <input
            inputMode="numeric"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Ex.: 1000000"
            className="h-12 min-w-0 flex-1 rounded-xl border border-border bg-background px-4 outline-none focus:border-primary"
          />
          <button type="button" onClick={save} className="h-12 rounded-xl bg-primary px-4 font-medium text-primary-foreground">
            Salvar
          </button>
        </div>
      )}

      {goal ? (
        <>
          <p className="tabular text-sm">
            {h(`${fmtSats(btcSats)} de ${fmtSats(goal)}`)} · {hidden ? HIDDEN : `${(pct * 100).toFixed(1).replace('.', ',')}%`}
          </p>
          <div className="h-2 overflow-hidden rounded-full bg-surface-2" role="progressbar" aria-valuenow={Math.round(pct * 100)} aria-valuemin={0} aria-valuemax={100}>
            <div className="h-full bg-primary" style={{ width: `${hidden ? 0 : pct * 100}%` }} />
          </div>
        </>
      ) : (
        !editing && <p className="text-xs text-muted">Conta só bitcoin de verdade (BTC, Lightning e L-BTC).</p>
      )}

      <h2 className="mt-1 text-sm text-muted">Acumulado por mês</h2>
      {gains.length === 0 ? (
        <p className="text-xs text-muted">Aparece depois dos primeiros registros diários. Abra o app e atualize.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {[...gains].reverse().map((g) => (
            <li key={g.month} className="tabular flex min-h-11 items-center justify-between text-sm">
              <span className="text-muted">{month(g.month)}</span>
              <span className={g.sats > 0 ? 'text-gain' : g.sats < 0 ? 'text-loss' : 'text-muted'}>
                {h(`${g.sats > 0 ? '+' : ''}${fmtSats(g.sats)}`)}
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-muted">Conta qualquer mudança no saldo de bitcoin, não só compras. Vale a partir dos registros do app.</p>
    </section>
  )
}
