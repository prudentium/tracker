import { useState } from 'react'
import { ChevronLeft, Copy, Eye, EyeOff, Pencil } from 'lucide-react'
import { HIDDEN, fmtDay, fmtQty, fmtQty2, fmtSats, fmtUsd, parseNumber, relativeTime } from '../lib/format'
import { looksLikeLiquidTransfer, type LinkedTransfer, type PurchasePatch } from '../lib/liquid'
import { isInflow } from '../lib/pl'
import { isOwnTransferLeg } from '../lib/timeline'
import { KIND_INFO, type AssetValuation } from '../lib/portfolio'
import type { Asset, BtcTxEvent } from '../lib/types'
import AssetIcon from './AssetIcon'
import PurchaseEditor from './PurchaseEditor'

interface Props {
  val: AssetValuation
  hasPrices: boolean
  hidden: boolean
  /** Voltando: desfaz o empurrão antes de a tela trocar. */
  leaving?: boolean
  onBack: () => void
  onEdit: () => void
  /** L-BTC de onde a transferência pode ter saído; sem ele, não há o que ligar. */
  lbtc?: Asset
  /** Marca a entrada como vinda do Liquid; devolve o erro, se recusar. */
  onLink?: (txid: string, sentSats: number) => string | undefined
  onUnlink?: (txid: string) => void
  /** Saldo DePix guardado, para o editor da compra; ausente sem ativo DePix. */
  depixBalance?: number
  /** Edita uma compra do recibo; devolve o erro, se recusar. */
  onEditPurchase?: (index: number, patch: PurchasePatch) => string | undefined
  onDeletePurchase?: (index: number) => void
  /** Transferências ligadas por compra, pelos lotes FIFO. */
  purchaseLinks?: { index: number; links: LinkedTransfer[] }[]
  /** Txids de transferências próprias detectadas entre carteiras cadastradas. */
  ownTxids?: Set<string>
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
 * Ponto à esquerda do rótulo: cheio = entrou, anel = saiu — a mesma
 * gramática do gráfico. Própria carteira e mista não levam ponto: a
 * ausência é o sinal. Pendente perde metade da opacidade. Decorativo:
 * o rótulo já diz a direção, e o valor já traz o sinal. Sem cor
 * semântica: verde/vermelho significam ganho/perda neste app.
 */
function MoveDot({ kind, pending }: { kind: BtcTxEvent['kind']; pending: boolean }) {
  if (kind === 'self' || kind === 'mixed') return null
  const ring = kind === 'send'
  return (
    <span
      aria-hidden
      className={`h-2 w-2 shrink-0 rounded-full ${ring ? 'border-2 border-foreground bg-transparent' : 'bg-foreground'} ${pending ? 'opacity-50' : ''}`}
    />
  )
}

/**
 * Detalhe é a tela do toque comum; editar virou ação secundária. Nada aqui
 * busca rede: saldo e movimentos vêm do que a atualização já guardou
 * no cofre. No modo oculto some a história inteira, não só os algarismos.
 */
export default function AssetDetail({ val, hasPrices, hidden, leaving = false, onBack, onEdit, lbtc, onLink, onUnlink, depixBalance, onEditPurchase, onDeletePurchase, purchaseLinks, ownTxids }: Props) {
  const { asset } = val
  const info = KIND_INFO[asset.kind]
  const [revealed, setRevealed] = useState(false)
  const [copied, setCopied] = useState('')
  // Ligação do Liquid, dentro dos Movimentos: uma entrada aberta por vez.
  const [openLink, setOpenLink] = useState<string | null>(null)
  const [sent, setSent] = useState('')
  const [linkError, setLinkError] = useState('')
  // Compra do recibo aberta no editor; o índice é a identidade dela no
  // cofre e não muda com a ordem da lista.
  const [editingPurchase, setEditingPurchase] = useState<number | null>(null)
  const h = (s: string) => (hidden ? HIDDEN : s)
  const events = asset.txHistory?.events ?? []
  const shown = recentEvents(events)
  const purchases = asset.kind === 'lbtc' ? asset.purchases ?? [] : []
  // Recibo: mais recentes primeiro, sem data por último.
  const sortedPurchases = purchases
    .map((purchase, index) => ({ purchase, index }))
    .sort((a, b) => (b.purchase.date ?? '').localeCompare(a.purchase.date ?? '') || b.index - a.index)
  const lastPurchase = sortedPurchases[0]?.purchase
  const linksOf = (index: number) => purchaseLinks?.find((x) => x.index === index)?.links ?? []
  const linkOf = (txid: string) => (asset.liquidLinks ?? []).find((l) => l.txid === txid)
  const lbtcSats = lbtc ? Math.round(lbtc.quantity * 1e8) : 0

  function toggleLink(e: BtcTxEvent) {
    setOpenLink(openLink === e.txid ? null : e.txid)
    setSent(String(e.netSats))
    setLinkError('')
  }

  function link(e: BtcTxEvent) {
    if (!onLink) return
    const sats = Math.round(parseNumber(sent))
    if (!Number.isFinite(sats) || sats <= 0) return setLinkError('Sats que saíram inválidos')
    const err = onLink(e.txid, sats)
    if (err) return setLinkError(err)
    setOpenLink(null)
    setLinkError('')
  }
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

      {!hidden && asset.kind === 'lbtc' && lastPurchase && (
      <section aria-label="Registros" className="flex flex-col gap-2">
        <div className="flex flex-col gap-2 rounded-2xl bg-surface p-4">
          <p className="tabular text-sm text-muted">
            {`${purchases.length} ${purchases.length === 1 ? 'compra' : 'compras'}`}
            {' · '}última {lastPurchase.date ? `em ${fmtDay(lastPurchase.date)}` : 'sem data'}: {fmtSats(lastPurchase.sats)}
            {lastPurchase.depix !== undefined && (
              <>
                {' · '}
                {fmtQty2(lastPurchase.depix)} DePix
              </>
            )}
          </p>
        </div>
        <ul className="flex flex-col divide-y divide-border overflow-hidden rounded-2xl bg-surface">
          {sortedPurchases.map(({ purchase, index }) => (
            <li key={index}>
              <button
                type="button"
                onClick={() => setEditingPurchase(index)}
                className="flex min-h-14 w-full items-center justify-between gap-3 px-4 py-2.5 text-left"
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  {/* Uma compra é uma entrada: o mesmo ponto cheio branco
                      dos Movimentos e do gráfico. */}
                  <MoveDot kind="receive" pending={false} />
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="text-[15px] font-medium">
                      {purchase.date ? fmtDay(purchase.date) : 'sem data'}
                    </span>
                    <span className="text-xs text-muted">
                      {purchase.depix !== undefined ? `${fmtQty2(purchase.depix)} DePix` : 'sem DePix'}
                    </span>
                  </span>
                </span>
                <span className="tabular shrink-0 text-[15px] whitespace-nowrap">{fmtSats(purchase.sats)}</span>
              </button>
            </li>
          ))}
        </ul>
        <p className="px-1 text-xs text-muted">Toque numa compra para editar ou apagar.</p>
      </section>
      )}

      {editingPurchase !== null && purchases[editingPurchase] && onEditPurchase && onDeletePurchase && (
        <PurchaseEditor
          purchase={purchases[editingPurchase]}
          linked={linksOf(editingPurchase)}
          depixBalance={depixBalance}
          onSave={(patch) => onEditPurchase(editingPurchase, patch)}
          onDelete={() => onDeletePurchase(editingPurchase)}
          onClose={() => setEditingPurchase(null)}
        />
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
                {shown.map((e) => {
                  // Transferência própria detectada lê como tal, nos dois
                  // lados — e não é do Liquid: veio da outra carteira
                  // cadastrada, então não há o que ligar.
                  const own = ownTxids ? isOwnTransferLeg(e, ownTxids) : false
                  const kind = own ? 'self' : e.kind
                  // Ligação do Liquid mora aqui, na linha da entrada: só
                  // entrada confirmada, só com L-BTC cadastrado. O resto
                  // continua linha comum, sem botão nem painel.
                  const linkable = e.confirmed && isInflow(e) && !!lbtc && !!onLink && !!onUnlink && !own
                  const linked = linkOf(e.txid)
                  const sentSats = Math.round(parseNumber(sent))
                  const feeSats = Number.isFinite(sentSats) ? sentSats - e.netSats : NaN
                  return (
                    <li key={e.txid} className="flex flex-col">
                      {linkable ? (
                        <button
                          type="button"
                          onClick={() => toggleLink(e)}
                          aria-expanded={openLink === e.txid}
                          className="flex min-h-14 w-full items-center justify-between gap-3 px-4 py-2.5 text-left"
                        >
                          <span className="flex min-w-0 items-center gap-2.5">
                            <MoveDot kind={kind} pending={!e.confirmed} />
                            <span className="flex min-w-0 flex-col gap-0.5">
                              <span className="text-[15px] font-medium">{EVENT_LABEL[kind]}</span>
                              <span className="text-xs text-muted">
                                {e.confirmed && e.time
                                  ? new Date(e.time * 1000).toLocaleDateString('pt-BR')
                                  : 'sem confirmação'}
                                {linked && ' · do Liquid'}
                              </span>
                            </span>
                          </span>
                          <span className="tabular shrink-0 text-[15px] whitespace-nowrap">
                            {e.netSats > 0 ? '+' : ''}
                            {fmtSats(e.netSats)}
                          </span>
                        </button>
                      ) : (
                        <div className="flex min-h-14 items-center justify-between gap-3 px-4 py-2.5">
                          <span className="flex min-w-0 items-center gap-2.5">
                            <MoveDot kind={kind} pending={!e.confirmed} />
                            <span className="flex min-w-0 flex-col gap-0.5">
                              <span className="text-[15px] font-medium">{EVENT_LABEL[kind]}</span>
                              <span className="text-xs text-muted">
                                {e.confirmed && e.time
                                  ? new Date(e.time * 1000).toLocaleDateString('pt-BR')
                                  : 'sem confirmação'}
                                {linked && ' · do Liquid'}
                              </span>
                            </span>
                          </span>
                          <span className="tabular shrink-0 text-[15px] whitespace-nowrap">
                            {e.netSats > 0 ? '+' : ''}
                            {fmtSats(e.netSats)}
                          </span>
                        </div>
                      )}
                      {linkable && openLink === e.txid && (
                        <div className="flex flex-col gap-2 px-4 pb-4">
                          {linked ? (
                            <div className="flex flex-col gap-2 rounded-xl bg-surface-2 p-3">
                              <p className="text-sm">
                                Do Liquid · {fmtSats(linked.sats)} enviados · taxa {fmtSats(linked.feeSats)}.
                              </p>
                              <button
                                type="button"
                                onClick={() => {
                                  onUnlink(e.txid)
                                  setOpenLink(null)
                                }}
                                className="h-11 rounded-xl border border-border text-sm"
                              >
                                Desfazer marcação
                              </button>
                            </div>
                          ) : (
                            <div className="flex flex-col gap-2 rounded-xl bg-surface-2 p-3">
                              {looksLikeLiquidTransfer(e.netSats, lbtcSats) && (
                                <p className="text-sm">
                                  Valor parecido com o seu L-BTC ({fmtSats(lbtcSats)}). Se veio de lá, marque: o
                                  L-BTC baixa e o patrimônio para de contar duas vezes.
                                </p>
                              )}
                              <label className="flex flex-col gap-1.5">
                                <span className="text-sm text-muted">Sats que saíram do Liquid</span>
                                <input
                                  autoComplete="off"
                                  inputMode="decimal"
                                  value={sent}
                                  onChange={(ev) => setSent(ev.target.value)}
                                  placeholder={String(e.netSats)}
                                  className="field w-full bg-background"
                                />
                                <span className="text-xs leading-relaxed text-muted">
                                  {Number.isFinite(feeSats) && feeSats >= 0
                                    ? `Taxa: ${fmtSats(feeSats)}.`
                                    : 'Saiu menos do que chegou — confira o valor.'}
                                </span>
                              </label>
                              {linkError && (
                                <p role="alert" className="text-sm text-loss">
                                  {linkError}
                                </p>
                              )}
                              <button
                                type="button"
                                onClick={() => link(e)}
                                className="h-11 rounded-xl bg-primary text-sm font-medium text-primary-foreground"
                              >
                                Marcar como vinda do Liquid
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </li>
                  )
                })}
              </ul>
              {events.length > shown.length && (
                <p className="px-1 text-xs text-muted">
                  {shown.length} mais recentes de {events.length}.
                </p>
              )}
              {val.coverage?.partial && (
                <p className="px-1 text-xs text-muted">
                  Ainda faltam movimentos antigos — atualize para continuar.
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
