import { useState, type FormEvent } from 'react'
import { Check } from 'lucide-react'
import { fmtDay, fmtQty, fmtQty2, fmtSats, parseNumber } from '../lib/format'
import type { LinkedTransfer, PurchasePatch } from '../lib/liquid'
import type { LbtcPurchase } from '../lib/types'
import { DayField } from './AssetForm'
import Modal from './Modal'

interface Props {
  purchase: LbtcPurchase
  /** Transferências ligadas que esta compra alimentou, pelos lotes. */
  linked: LinkedTransfer[]
  /** Saldo DePix guardado; ausente sem ativo DePix. */
  depixBalance?: number
  /** Salva a correção; devolve o erro, se recusar. */
  onSave: (patch: PurchasePatch) => string | undefined
  onDelete: () => void
  onClose: () => void
}

/**
 * Corrigir uma compra do recibo: data, sats e DePix pago, com os mesmos
 * campos do formulário — sats com eco em BTC, data com "Não sei a data",
 * DePix opcional. Apagar devolve o DePix e tira do L-BTC só o que resta
 * do lote; se a compra alimentou uma transferência ligada, a marcação é
 * desfeita e a entrada on-chain fica como entrada comum. Apagar aqui não
 * apaga os backups já exportados.
 */
export default function PurchaseEditor({ purchase, linked, depixBalance, onSave, onDelete, onClose }: Props) {
  const [sats, setSats] = useState(String(purchase.sats))
  const [date, setDate] = useState(purchase.date ?? '')
  const [unknownDate, setUnknownDate] = useState(!purchase.date)
  const [depix, setDepix] = useState(purchase.depix !== undefined ? String(purchase.depix).replace('.', ',') : '')
  const [error, setError] = useState('')

  const parsedSats = parseNumber(sats)
  const parsedDepix = depix.trim() ? parseNumber(depix) : undefined
  const newDate = unknownDate || !date ? undefined : date
  const dirty =
    parsedSats !== purchase.sats || newDate !== purchase.date || parsedDepix !== purchase.depix

  function submit(e: FormEvent) {
    e.preventDefault()
    setError('')
    const err = onSave({
      sats: parsedSats,
      ...(newDate ? { date: newDate } : {}),
      ...(parsedDepix !== undefined ? { depix: parsedDepix } : {}),
    })
    if (err) return setError(err)
    onClose()
  }

  function remove() {
    const linkedPart =
      linked.length > 0 ? ' A entrada on-chain ligada será desmarcada e fica como entrada comum.' : ''
    if (!window.confirm(`Apagar esta compra? O DePix pago volta ao saldo.${linkedPart}`)) return
    onDelete()
    onClose()
  }

  return (
    <Modal
      title="Editar compra"
      dirty={dirty}
      onClose={onClose}
      footer={
        <div className="flex flex-col gap-2">
          <p className="text-xs text-muted">Apagar aqui não apaga os backups já exportados.</p>
          {error && (
            <p role="alert" className="text-sm text-loss">
              {error}
            </p>
          )}
          <div className="flex gap-3">
            <button
              type="button"
              onClick={remove}
              className="h-12 flex-1 rounded-xl border border-border text-loss"
            >
              Apagar compra
            </button>
            <button
              type="submit"
              form="purchase-form"
              className="h-12 flex-[2] rounded-xl bg-primary font-medium text-primary-foreground"
            >
              Salvar
            </button>
          </div>
        </div>
      }
    >
      <form id="purchase-form" onSubmit={submit} className="flex flex-col gap-4">
        {linked.length > 0 && (
          <div className="flex flex-col gap-1.5 rounded-xl bg-surface-2 p-3 text-sm">
            <p>Esta compra tem uma transferência ligada:</p>
            <ul className="flex flex-col gap-0.5">
              {linked.map((l) => (
                <li key={l.txid} className="tabular">
                  {l.label} · {fmtDay(l.date)} · {fmtSats(l.sats)} enviados.
                </li>
              ))}
            </ul>
            <p className="text-muted">
              Se apagar, a marcação será desfeita e a entrada fica como entrada comum. A entrada on-chain não é
              apagada.
            </p>
          </div>
        )}
        <label className="flex min-w-0 flex-col gap-1.5">
          <span className="text-sm text-muted">Qtd. (sats)</span>
          <input
            autoComplete="off"
            inputMode="numeric"
            value={sats}
            onChange={(e) => setSats(e.target.value)}
            placeholder="0"
            className="field w-full min-w-0 bg-background"
          />
          {Number.isInteger(parsedSats) && parsedSats > 0 && (
            <span className="text-xs text-muted">≈ {fmtQty(parsedSats / 1e8, 8)} BTC</span>
          )}
        </label>
        <DayField
          label="Dia dessa compra"
          value={date}
          hint="Sem data: o registro fica sem dia e sem marca no gráfico."
          hintChosen="O registro fica com este dia e aparece no gráfico."
          disabled={unknownDate}
          onChange={(d) => {
            setUnknownDate(false)
            setDate(d)
          }}
        />
        <button
          type="button"
          role="checkbox"
          aria-checked={unknownDate}
          onClick={() => {
            setUnknownDate(!unknownDate)
            if (!unknownDate) setDate('')
          }}
          className="flex min-h-11 items-center gap-2 text-left text-[15px]"
        >
          <span className="flex-1">Não sei a data</span>
          {unknownDate && <Check className="size-5 text-primary" aria-hidden />}
        </button>
        <label className="flex flex-col gap-1.5">
          <span className="text-sm text-muted">DePix pago nessa compra (opcional)</span>
          <input
            autoComplete="off"
            inputMode="decimal"
            value={depix}
            onChange={(e) => setDepix(e.target.value)}
            placeholder="0,00"
            className="field w-full bg-background"
          />
          <span className="text-xs leading-relaxed text-muted">
            {depixBalance !== undefined
              ? `Sai do seu DePix (saldo ${fmtQty2(depixBalance)}).`
              : 'Sem ativo DePix cadastrado: o saldo não será baixado.'}
          </span>
        </label>
      </form>
    </Modal>
  )
}
