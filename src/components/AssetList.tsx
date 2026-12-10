import { AlertCircle } from 'lucide-react'
import { HIDDEN, fmtPctShort, fmtQty, fmtSats, fmtUsd, relativeTime, signedUsdShort } from '../lib/format'
import { historyMakesPartial, KIND_INFO, type AssetValuation } from '../lib/portfolio'
import type { Asset } from '../lib/types'
import AssetIcon from './AssetIcon'

interface Props {
  vals: AssetValuation[]
  hasPrices: boolean
  hidden: boolean
  onSelect: (a: Asset) => void
}

/**
 * Linha sempre igual: nome, quantidade curta (sats, não fração longa de
 * BTC), valor e — quando existe — L/P. Fatia do total já está na barra de
 * alocação; frescor só aparece quando o saldo está velho ou falhou.
 *
 * O L/P divide a segunda linha com a quantidade, em vez de morar numa
 * coluna da direita: antes a coluna tinha a largura da frase mais larga
 * (o L/P com centavos) e era o nome que truncava — "BTC on-c…". Agora o
 * nome só disputa com o valor, o L/P da lista vem curto (ver format) e sem a
 * setinha (a linha inteira é o toque, como nas listas de finanças do iOS).
 * Nome salvo nunca é encurtado nos dados; nome personalizado muito longo
 * continua truncando na tela, inteiro no formulário.
 */
export default function AssetList({ vals, hasPrices, hidden, onSelect }: Props) {
  if (vals.length === 0) {
    return (
      <p className="rounded-2xl border border-dashed border-border p-6 text-center text-sm text-muted">
        Nenhum ativo ainda.
      </p>
    )
  }

  const h = (s: string) => (hidden ? HIDDEN : s)

  return (
    <ul className="flex flex-col divide-y divide-border overflow-hidden rounded-2xl bg-surface">
      {vals.map((v) => {
        const info = KIND_INFO[v.asset.kind]
        const tone = v.pnlUsd > 0 ? 'text-gain' : v.pnlUsd < 0 ? 'text-loss' : 'text-muted'
        const qty = info.btcBased ? fmtSats(v.asset.quantity * 1e8) : `${fmtQty(v.asset.quantity, 2)} ${info.unit}`
        const tags = [v.pnlEstimated && 'est.', (v.unpricedSats > 0 || historyMakesPartial(v)) && 'parcial'].filter(Boolean).join(' · ')
        const stale =
          info.auto && (!v.asset.updatedAt || Date.now() - new Date(v.asset.updatedAt).getTime() > 3_600_000)
        return (
          <li key={v.asset.id}>
            <button
              type="button"
              onClick={() => onSelect(v.asset)}
              className="grid min-h-16 w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 px-4 py-2.5 text-left active:bg-surface-2"
            >
              <span className="row-span-2">
                <AssetIcon kind={v.asset.kind} />
              </span>
              <span className="flex min-w-0 items-center gap-1.5 text-[17px] font-medium">
                <span className="truncate">{v.asset.label}</span>
                {v.asset.error && <AlertCircle className="size-4 shrink-0 text-loss" aria-label="Erro ao atualizar" />}
              </span>
              <span className="tabular text-[17px] font-medium whitespace-nowrap">{h(fmtUsd(v.valueUsd))}</span>
              <span className="col-span-2 flex min-w-0 items-baseline justify-between gap-3">
                <span className="tabular truncate text-[13px] text-muted">
                  {h(qty)}
                  {(stale || v.asset.error) && ` · ${relativeTime(v.asset.updatedAt)}`}
                </span>
                {/* Oculto: nem percentual nem a cor do sinal. Sem preços, L/P
                    leria como perda de 100%. */}
                {!hidden && hasPrices && v.costUsd > 0 && (
                  <span className={`tabular shrink-0 text-xs whitespace-nowrap ${tone}`}>
                    {signedUsdShort(v.pnlUsd)} · {fmtPctShort(v.pnlPct)}
                    {tags && <span className="opacity-70"> {tags}</span>}
                  </span>
                )}
                {!hidden && hasPrices && v.costUsd === 0 && v.unpricedSats > 0 && (
                  <span className="shrink-0 text-xs text-muted">sem preço</span>
                )}
              </span>
            </button>
          </li>
        )
      })}
    </ul>
  )
}
