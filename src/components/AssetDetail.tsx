import { useState } from 'react'
import { ChevronLeft, ChevronRight, Copy, Eye, EyeOff, Pencil } from 'lucide-react'
import { HIDDEN, fmtBrl, fmtDay, fmtPct, fmtQty, fmtSats, fmtUsd, relativeTime, signedUsd } from '../lib/format'
import { historyPartialText } from '../lib/btc'
import { KIND_INFO, type AssetValuation } from '../lib/portfolio'
import type { BtcTxEvent } from '../lib/types'
import AssetIcon from './AssetIcon'

interface Props {
  val: AssetValuation
  hasPrices: boolean
  hidden: boolean
  /** Voltando: desfaz o empurrão antes de a tela trocar. */
  leaving?: boolean
  onBack: () => void
  onEdit: () => void
  onShowPnl: () => void
}

/** Começo e fim bastam para reconhecer; o meio só sob demanda. */
export function maskSource(source: string): string {
  const s = source.trim()
  return s.length <= 16 ? '••••' : `${s.slice(0, 8)}…${s.slice(-6)}`
}

/** Sem confirmação primeiro, depois o mais recente. Só o cache do cofre. */
export function recentEvents(events: BtcTxEvent[], limit = 20): BtcTxEvent[] {
  return [...events]
    .sort((a, b) => Number(a.confirmed) - Number(b.confirmed) || (b.time ?? 0) - (a.time ?? 0))
    .slice(0, limit)
}

const EVENT_LABEL: Record<BtcTxEvent['kind'], string> = {
  receive: 'Entrada',
  send: 'Saída',
  self: 'Própria carteira',
  mixed: 'Mista',
}

/**
 * Detalhe é a tela do toque comum; editar virou ação secundária. Nada aqui
 * busca rede: saldo, L/P e movimentos vêm do que a atualização já guardou
 * no cofre. No modo oculto some a história inteira, não só os algarismos.
 */
export default function AssetDetail({ val, hasPrices, hidden, leaving = false, onBack, onEdit, onShowPnl }: Props) {
  const { asset } = val
  const info = KIND_INFO[asset.kind]
  const [revealed, setRevealed] = useState(false)
  const [copied, setCopied] = useState('')
  const h = (s: string) => (hidden ? HIDDEN : s)
  const events = asset.txHistory?.events ?? []
  const shown = recentEvents(events)
  const lastPurchase = asset.kind === 'lbtc' ? asset.purchases?.at(-1) : undefined
  const tone = val.pnlUsd > 0 ? 'text-gain' : val.pnlUsd < 0 ? 'text-loss' : 'text-muted'
  const quantity = info.btcBased
    ? `${fmtSats(asset.quantity * 1e8)} · ${fmtQty(asset.quantity)} BTC`
    : `${fmtQty(asset.quantity, asset.kind === 'depix' ? 2 : 6)} ${info.unit}`

  async function copySource() {
    if (!asset.source) return
    try {
      await navigator.clipboard.writeText(asset.source)
      setCopied('Copiado')
    } catch {
      setCopied('Não deu para copiar')
    }
  }

  return (
    <section aria-labelledby="asset-detail-title" className={`${leaving ? 'detail-leave' : 'detail-enter'} flex flex-col gap-5`}>
      <button
        type="button"
        onClick={onBack}
        className="-ml-2 flex h-11 items-center gap-0.5 self-start pr-3 text-[17px] text-primary"
      >
        <ChevronLeft className="size-5" aria-hidden />
        Carteira
      </button>

      <div className="flex flex-col items-start gap-3 px-1">
        <AssetIcon kind={asset.kind} size={56} />
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 id="asset-detail-title" className="text-[28px] leading-tight font-semibold tracking-tight break-words">
            {asset.label}
          </h2>
          <p className="text-sm text-muted">
            {asset.label === info.name
              ? info.auto
                ? `Atualizado ${relativeTime(asset.updatedAt)}`
                : 'Manual'
              : `${info.name} · ${info.auto ? `atualizado ${relativeTime(asset.updatedAt)}` : 'manual'}`}
          </p>
        </div>
        <div className="flex flex-col gap-1">
          <p className="tabular text-[34px] leading-tight font-semibold tracking-tight">
            {hidden ? HIDDEN : hasPrices ? fmtUsd(val.valueUsd) : 'Sem preço ainda'}
          </p>
          <p className="tabular text-[15px] text-muted">
            {h(quantity)}
          </p>
        </div>
        {!hidden && val.pendingSats !== 0 && (
          <p className="tabular text-sm text-muted">
            {val.pendingSats > 0 ? '+' : ''}
            {fmtSats(val.pendingSats)} pendente, sem confirmação.
          </p>
        )}
        {asset.error && (
          <p role="alert" className="text-sm text-loss">
            Última atualização falhou. O saldo mostrado é o anterior.
          </p>
        )}
      </div>

      {info.btcBased && (
      <section aria-labelledby="asset-pnl-title" className="flex flex-col gap-2">
        <h3 id="asset-pnl-title" className="px-1 text-sm font-semibold text-muted">
          L/P
        </h3>
        <div className="flex flex-col gap-2 rounded-2xl bg-surface p-4">
          {hidden ? (
            <p className="tabular text-[17px]">{HIDDEN}</p>
          ) : !hasPrices ? (
            <p className="text-sm text-muted">Atualize para buscar os preços.</p>
          ) : val.costUsd > 0 ? (
            <>
              <p className={`tabular text-[20px] font-semibold ${tone}`}>
                {signedUsd(val.pnlUsd)} · {fmtPct(val.pnlPct)}
                {val.pnlEstimated && <span className="text-sm font-normal opacity-70"> estimado</span>}
              </p>
              <p className="tabular text-sm text-muted">
                Custo {fmtUsd(val.costUsd)} · médio {fmtUsd(val.avgPriceUsd)} por {info.unit}
                {(asset.avgPriceUsd ?? 0) > 0 && ' (informado por você)'}
              </p>
              {val.unpricedSats > 0 && (
                <p className="tabular text-sm text-muted">{fmtSats(val.unpricedSats)} sem preço, fora do L/P.</p>
              )}
            </>
          ) : val.unpricedSats > 0 ? (
            <p className="tabular text-sm text-muted">{fmtSats(val.unpricedSats)} sem preço, fora do L/P.</p>
          ) : (
            <p className="text-sm text-muted">
              {asset.avgPriceBrl > 0
                ? `Preço médio antigo de ${fmtBrl(asset.avgPriceBrl)}, sem data. Informe o preço em dólar em Editar para o L/P voltar.`
                : asset.kind === 'btc-onchain'
                  ? 'Ainda sem entradas com preço. Atualize os saldos.'
                  : 'Sem custo conhecido. O preço médio fica em Editar.'}
            </p>
          )}
          {!hidden && val.coverage?.partial && (
            <p className="text-sm text-muted">{historyPartialText(val.coverage.reason)}</p>
          )}
          {!hidden && asset.kind === 'lbtc' && lastPurchase && (
            <p className="tabular text-sm text-muted">
              {(asset.purchases?.length ?? 0) === 1 ? '1 compra registrada' : `${asset.purchases?.length} compras registradas`}
              {' · '}última {lastPurchase.date ? `em ${fmtDay(lastPurchase.date)}` : 'sem data'}: {fmtSats(lastPurchase.sats)}
              {' · '}
              {lastPurchase.real ? 'custo real' : 'mercado na entrada'}
            </p>
          )}
          {asset.kind === 'btc-onchain' && (
            <button
              type="button"
              onClick={onShowPnl}
              className="mt-1 flex min-h-11 items-center justify-between gap-3 border-t border-border pt-3 text-left text-[15px] font-medium text-primary"
            >
              Entradas e preços
              <ChevronRight className="size-4 shrink-0 text-muted" aria-hidden />
            </button>
          )}
        </div>
      </section>
      )}

      {asset.kind === 'btc-onchain' && !hidden && (
        <section aria-labelledby="asset-history-title" className="flex flex-col gap-2">
          <h3 id="asset-history-title" className="px-1 text-sm font-semibold text-muted">
            Movimentos
          </h3>
          {shown.length === 0 ? (
            <p className="rounded-2xl bg-surface p-4 text-sm text-muted">Nenhum movimento guardado ainda. Atualize os saldos.</p>
          ) : (
            <>
              <ul className="flex flex-col divide-y divide-border overflow-hidden rounded-2xl bg-surface">
                {shown.map((e) => (
                  <li key={e.txid} className="flex min-h-14 items-center justify-between gap-3 px-4 py-2.5">
                    <span className="flex min-w-0 flex-col gap-0.5">
                      <span className="text-[15px] font-medium">{EVENT_LABEL[e.kind]}</span>
                      <span className="text-xs text-muted">
                        {e.confirmed && e.time
                          ? new Date(e.time * 1000).toLocaleDateString('pt-BR')
                          : 'sem confirmação'}
                        {(asset.liquidLinks ?? []).some((l) => l.txid === e.txid) && ' · do Liquid'}
                      </span>
                    </span>
                    <span className="tabular shrink-0 text-[15px] whitespace-nowrap">
                      {e.netSats > 0 ? '+' : ''}
                      {fmtSats(e.netSats)}
                    </span>
                  </li>
                ))}
              </ul>
              {events.length > shown.length && (
                <p className="px-1 text-xs text-muted">
                  {shown.length} mais recentes de {events.length}.
                </p>
              )}
            </>
          )}
        </section>
      )}

      {asset.source && (
        <section aria-labelledby="asset-source-title" className="flex flex-col gap-2">
          <h3 id="asset-source-title" className="px-1 text-sm font-semibold text-muted">
            Origem pública
          </h3>
          <div className="flex flex-col gap-3 rounded-2xl bg-surface p-4">
            <p className="font-mono text-[13px] leading-relaxed break-all">
              {revealed ? asset.source : maskSource(asset.source)}
            </p>
            {(asset.addressCount || asset.scanCache?.fullScanAt) && (
              <p className="text-xs text-muted">
                {asset.addressCount ? `${asset.addressCount} endereços consultados` : ''}
                {asset.addressCount && asset.scanCache?.fullScanAt ? ' · ' : ''}
                {asset.scanCache?.fullScanAt &&
                  `varredura completa ${relativeTime(asset.scanCache.fullScanAt)}`}
              </p>
            )}
            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => setRevealed(!revealed)}
                aria-expanded={revealed}
                className="flex h-11 flex-1 items-center justify-center gap-2 rounded-xl border border-border text-sm font-medium"
              >
                {revealed ? <EyeOff className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}
                {revealed ? 'Esconder' : 'Revelar'}
              </button>
              <button
                type="button"
                onClick={copySource}
                className="flex h-11 flex-1 items-center justify-center gap-2 rounded-xl border border-border text-sm font-medium"
              >
                <Copy className="size-4" aria-hidden />
                Copiar
              </button>
            </div>
            {copied && (
              <p role="status" className="text-xs text-muted">
                {copied}
              </p>
            )}
          </div>
        </section>
      )}

      <button
        type="button"
        onClick={onEdit}
        className="glass flex h-12 items-center justify-center gap-2 rounded-2xl text-[15px] font-medium text-primary"
      >
        <Pencil className="size-4" aria-hidden />
        Editar ativo
      </button>
    </section>
  )
}
