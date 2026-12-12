import { useEffect, useMemo, useState } from 'react'
import { Check, ChevronLeft, Copy, Eye, EyeOff, Pencil } from 'lucide-react'
import { fmtDay, fmtQty, fmtQty2, fmtSats, fmtUsd, hideValue, parseNumber, relativeTime } from '../lib/format'
import { looksLikeLiquidTransfer, type LinkedTransfer, type PurchasePatch } from '../lib/liquid'
import { formatTopUpNotice } from '../lib/lightning'
import { isInflow } from '../lib/pl'
import { buildTxLabelIndex, detectOwnTransfers, resolveOwnTxids, resolveTxClass, txClassChangesChart, type TxClass } from '../lib/timeline'
import { KIND_INFO, type AssetValuation } from '../lib/portfolio'
import type { Asset, BtcTxEvent, TxLabel } from '../lib/types'
import AssetIcon from './AssetIcon'
import { DayField } from './AssetForm'
import HiddenValue from './HiddenValue'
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
  /** Todos os ativos, para resolver a classe final (manual vence detecção). */
  assets?: Asset[]
  /** Grava o rótulo manual de uma entrada. */
  onRelabel?: (txid: string, label: TxLabel) => void
  /** Apaga o rótulo manual: a entrada volta ao automático. */
  onClearLabel?: (txid: string) => void
  /** Registra uma recarga de Lightning e soma ao saldo; devolve o erro, se recusar. */
  onTopUp?: (sats: number, date?: string, reason?: string) => string | undefined
  /** Ajusta o saldo de Lightning sem data e sem registro; devolve o erro, se recusar. */
  onAdjustBalance?: (sats: number) => string | undefined
  /** Painel de Lightning aberto ao nascer; só os testes abrem sem tocar. */
  initialLightningPanel?: 'recarga' | 'ajuste' | null
  /** Painel aberto ao nascer; só os testes abrem sem tocar. */
  initialOpenPanel?: string | null
  /** Confirmação pendente ao nascer; só os testes a mostram sem tocar. */
  initialPending?: TxLabel | 'clear' | null
  /** Origem revelada ao nascer; só os testes revelam sem tocar. */
  initialRevealed?: boolean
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

const EVENT_LABEL: Record<TxClass, string> = {
  buy: 'Compra',
  own: 'Própria carteira',
  received: 'Recebimento',
  receive: 'Entrada',
  send: 'Saída',
  self: 'Própria carteira',
  mixed: 'Mista',
}

/** As três opções do painel, na ordem da tela. */
const LABEL_OPTIONS: [TxLabel, string][] = [
  ['buy', 'Compra'],
  ['own', 'Própria carteira'],
  ['received', 'Recebimento'],
]

/**
 * Ponto à esquerda do rótulo: cheio = entrou, anel = saiu — a mesma
 * gramática do gráfico. Própria carteira e mista não levam ponto: a
 * ausência é o sinal. Pendente perde metade da opacidade. Decorativo:
 * o rótulo já diz a direção, e o valor já traz o sinal. Sem cor
 * semântica: verde/vermelho significam ganho/perda neste app.
 */
function MoveDot({ cls, pending }: { cls: TxClass; pending: boolean }) {
  if (cls === 'own' || cls === 'self' || cls === 'mixed') return null
  const ring = cls === 'send'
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
export default function AssetDetail({ val, hasPrices, hidden, leaving = false, onBack, onEdit, lbtc, onLink, onUnlink, depixBalance, onEditPurchase, onDeletePurchase, purchaseLinks, assets, onRelabel, onClearLabel, onTopUp, onAdjustBalance, initialLightningPanel = null, initialOpenPanel = null, initialPending = null, initialRevealed = false }: Props) {
  const { asset } = val
  const info = KIND_INFO[asset.kind]
  const [revealed, setRevealed] = useState(initialRevealed)
  // Ocultar reseta a revelação: a origem não fica revelada por baixo do
  // olho, nem volta revelada quando mostrar de novo. O `shown` abaixo é
  // a rede de segurança — mesmo sem o efeito correr, oculto nunca mostra.
  useEffect(() => {
    if (hidden) setRevealed(false)
  }, [hidden])
  const sourceShown = revealed && !hidden
  const [copied, setCopied] = useState('')
  // Painel dentro da linha, em Movimentos: uma entrada aberta por vez,
  // com a classificação primeiro e o Liquid abaixo, quando há os dois.
  const [openPanel, setOpenPanel] = useState<string | null>(initialOpenPanel)
  const [sent, setSent] = useState('')
  const [linkError, setLinkError] = useState('')
  // Segundo toque pendente: só quando a troca redesenha o gráfico ou
  // muda a outra perna. Sem ele, um toque grava e fecha.
  const [pending, setPending] = useState<TxLabel | 'clear' | null>(initialPending)
  // Classe final de cada evento, resolvida sobre todos os ativos: a
  // correção manual vence a detecção, que vence o kind da cadeia.
  const allAssets = assets ?? [asset]
  const labelIndex = useMemo(() => buildTxLabelIndex(allAssets), [allAssets])
  const ownTxids = useMemo(() => resolveOwnTxids(allAssets), [allAssets])
  const detectedTxids = useMemo(() => detectOwnTransfers(allAssets), [allAssets])
  const classOf = (e: BtcTxEvent): TxClass => resolveTxClass(labelIndex, ownTxids, asset.id, e)
  /** Classe sem a correção deste ativo: o "automático" de voltar atrás. */
  const autoClassOf = (e: BtcTxEvent): TxClass => {
    const without = allAssets.map((a) =>
      a.id === asset.id ? { ...a, txLabels: (a.txLabels ?? []).filter((l) => l.txid !== e.txid) } : a,
    )
    return resolveTxClass(buildTxLabelIndex(without), resolveOwnTxids(without), asset.id, e)
  }
  // Compra do recibo aberta no editor; o índice é a identidade dela no
  // cofre e não muda com a ordem da lista.
  const [editingPurchase, setEditingPurchase] = useState<number | null>(null)
  // Lightning: um painel por vez (recarga ou ajuste), com a confirmação
  // transitória do último gesto. Gasto não tem painel: não se anota.
  const [lnPanel, setLnPanel] = useState<'recarga' | 'ajuste' | null>(initialLightningPanel)
  const [lnSats, setLnSats] = useState('')
  const [lnDate, setLnDate] = useState('')
  const [lnReason, setLnReason] = useState('')
  const [lnAdjust, setLnAdjust] = useState('')
  const [lnError, setLnError] = useState('')
  const [lnNotice, setLnNotice] = useState('')
  const h = (s: string) => hideValue(hidden, s)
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
  // Recargas: mais recentes primeiro, sem data por último, como o recibo.
  const topUps = asset.kind === 'lightning' ? asset.topUps ?? [] : []
  const sortedTopUps = topUps
    .map((topUp, index) => ({ topUp, index }))
    .sort((a, b) => (b.topUp.date ?? '').localeCompare(a.topUp.date ?? '') || b.index - a.index)

  function openLnPanel(panel: 'recarga' | 'ajuste') {
    setLnPanel(lnPanel === panel ? null : panel)
    setLnError('')
    setLnNotice('')
    if (panel === 'ajuste') setLnAdjust(String(Math.round(asset.quantity * 1e8)))
  }

  function saveTopUp() {
    if (!onTopUp) return
    const sats = parseNumber(lnSats)
    if (!Number.isInteger(sats) || sats <= 0) return setLnError('Sats da recarga inválidos')
    const err = onTopUp(sats, lnDate || undefined, lnReason.trim() || undefined)
    if (err) return setLnError(err)
    setLnNotice(formatTopUpNotice(sats, lnDate || undefined))
    setLnSats('')
    setLnDate('')
    setLnReason('')
    setLnError('')
    setLnPanel(null)
  }

  function saveAdjust() {
    if (!onAdjustBalance) return
    const sats = parseNumber(lnAdjust)
    if (!Number.isInteger(sats) || sats < 0) return setLnError('Saldo inválido')
    const err = onAdjustBalance(sats)
    if (err) return setLnError(err)
    setLnNotice('Saldo ajustado à mão, sem data')
    setLnError('')
    setLnPanel(null)
  }

  function togglePanel(e: BtcTxEvent) {
    setOpenPanel(openPanel === e.txid ? null : e.txid)
    setSent(String(e.netSats))
    setLinkError('')
    setPending(null)
  }

  function link(e: BtcTxEvent) {
    if (!onLink) return
    const sats = Math.round(parseNumber(sent))
    if (!Number.isFinite(sats) || sats <= 0) return setLinkError('Sats que saíram inválidos')
    const err = onLink(e.txid, sats)
    if (err) return setLinkError(err)
    setOpenPanel(null)
    setLinkError('')
  }

  /** A outra perna muda de leitura quando esta deixa de ser própria. */
  const twinChanges = (e: BtcTxEvent, from: TxClass, to: TxClass) =>
    detectedTxids.has(e.txid) && from === 'own' && (to === 'buy' || to === 'received' || to === 'receive')

  /** O que a troca faz ao gráfico, dito antes de gravar. */
  function consequenceLines(e: BtcTxEvent, from: TxClass, to: TxClass): string[] {
    const lines: string[] = []
    if (to === 'own' && from !== 'own') lines.push('No gráfico de sats, este dia deixa de subir — só a taxa desce.')
    if (from === 'own' && to !== 'own') lines.push('No gráfico de sats, este dia passa a subir.')
    if (twinChanges(e, from, to)) lines.push('A outra perna passa a ler Saída.')
    return lines
  }

  /** Tocar num rótulo grava na hora, salvo quando o gráfico muda. */
  function chooseLabel(e: BtcTxEvent, label: TxLabel) {
    if (!onRelabel) return
    const current = classOf(e)
    if (label === current) {
      setOpenPanel(null)
      setPending(null)
      return
    }
    if (txClassChangesChart(current, label) || twinChanges(e, current, label)) {
      setPending(label)
      return
    }
    onRelabel(e.txid, label)
    setOpenPanel(null)
  }

  /** Voltar ao automático apaga a correção; o gráfico pode mudar junto. */
  function chooseClear(e: BtcTxEvent) {
    if (!onClearLabel) return
    const current = classOf(e)
    const auto = autoClassOf(e)
    if (txClassChangesChart(current, auto) || twinChanges(e, current, auto)) {
      setPending('clear')
      return
    }
    onClearLabel(e.txid)
    setOpenPanel(null)
  }

  function confirmPending(e: BtcTxEvent) {
    if (!pending) return
    if (pending === 'clear') onClearLabel?.(e.txid)
    else onRelabel?.(e.txid, pending)
    setPending(null)
    setOpenPanel(null)
  }
  const quantity = info.btcBased
    ? `${fmtSats(asset.quantity * 1e8)} · ${fmtQty(asset.quantity)} BTC`
    : `${fmtQty(asset.quantity, asset.kind === 'depix' ? 2 : 6)} ${info.unit}`

  /** Copiar só copia com a origem revelada: sem ela, o botão nem aparece. */
  async function copySource() {
    if (!sourceShown || !asset.source) return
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
                ? asset.updatedAt
                  ? `Atualizado ${relativeTime(asset.updatedAt)}`
                  : 'Nunca atualizado'
                : 'Manual'
              : `${info.name} · ${info.auto ? (asset.updatedAt ? `atualizado ${relativeTime(asset.updatedAt)}` : 'nunca atualizado') : 'manual'}`}
          </p>
        </div>
        <div className="flex flex-col gap-1">
          <p className="tabular text-[34px] leading-tight font-semibold tracking-tight">
            {hidden ? <HiddenValue /> : hasPrices ? fmtUsd(val.valueUsd) : 'Sem preço ainda'}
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
                  <MoveDot cls="receive" pending={false} />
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

      {!hidden && asset.kind === 'lightning' && (
      <section aria-label="Recargas" className="flex flex-col gap-2">
        <div className="flex flex-col gap-3 rounded-2xl bg-surface p-4">
          <p className="text-sm text-muted">
            Saldo para gastar, ajustado à mão.
            {topUps.length === 0 && asset.quantity > 0 && ' Saldo inicial, sem data.'}
          </p>
          <div className="flex gap-3">
            <button
              type="button"
              onClick={() => openLnPanel('recarga')}
              aria-expanded={lnPanel === 'recarga'}
              className="h-11 flex-1 rounded-xl bg-primary text-sm font-medium text-primary-foreground"
            >
              Recarregar
            </button>
            <button
              type="button"
              onClick={() => openLnPanel('ajuste')}
              aria-expanded={lnPanel === 'ajuste'}
              className="h-11 flex-1 rounded-xl border border-border text-sm font-medium"
            >
              Ajustar saldo
            </button>
          </div>
          {lnPanel === 'recarga' && (
            <div className="flex flex-col gap-3 rounded-xl bg-surface-2 p-3">
              <label className="flex flex-col gap-1.5">
                <span className="text-sm text-muted">Quantos sats?</span>
                <input
                  autoComplete="off"
                  inputMode="numeric"
                  value={lnSats}
                  onChange={(e) => setLnSats(e.target.value)}
                  placeholder="0"
                  className="field w-full bg-background"
                />
                {Number.isInteger(parseNumber(lnSats)) && parseNumber(lnSats) > 0 && (
                  <span className="text-xs text-muted">≈ {fmtQty(parseNumber(lnSats) / 1e8, 8)} BTC</span>
                )}
              </label>
              <DayField
                label="Dia da recarga"
                value={lnDate}
                hint="Sem data: o registro fica sem dia. Não marca gráfico nenhum."
                hintChosen="O registro fica com este dia. Não marca gráfico nenhum."
                onChange={setLnDate}
              />
              <label className="flex flex-col gap-1.5">
                <span className="text-sm text-muted">De onde veio? (opcional)</span>
                <input
                  autoComplete="off"
                  value={lnReason}
                  onChange={(e) => setLnReason(e.target.value)}
                  maxLength={40}
                  placeholder="Ex.: da BlueWallet"
                  className="field w-full bg-background"
                />
              </label>
              {lnError && (
                <p role="alert" className="text-sm text-loss">
                  {lnError}
                </p>
              )}
              <button
                type="button"
                onClick={saveTopUp}
                className="h-11 rounded-xl bg-primary text-sm font-medium text-primary-foreground"
              >
                Salvar recarga
              </button>
            </div>
          )}
          {lnPanel === 'ajuste' && (
            <div className="flex flex-col gap-3 rounded-xl bg-surface-2 p-3">
              <label className="flex flex-col gap-1.5">
                <span className="text-sm text-muted">Saldo novo (sats)</span>
                <input
                  autoComplete="off"
                  inputMode="numeric"
                  value={lnAdjust}
                  onChange={(e) => setLnAdjust(e.target.value)}
                  placeholder="0"
                  className="field w-full bg-background"
                />
                <span className="text-xs leading-relaxed text-muted">
                  Sem data e sem registro: só o número muda.
                </span>
              </label>
              {lnError && (
                <p role="alert" className="text-sm text-loss">
                  {lnError}
                </p>
              )}
              <button
                type="button"
                onClick={saveAdjust}
                className="h-11 rounded-xl bg-primary text-sm font-medium text-primary-foreground"
              >
                Salvar ajuste
              </button>
            </div>
          )}
          {lnNotice && (
            <p role="status" className="text-sm">
              {lnNotice}
            </p>
          )}
        </div>
        {sortedTopUps.length === 0 ? (
          <p className="rounded-2xl bg-surface p-4 text-sm text-muted">
            Nada registrado ainda. Recarregue para começar.
          </p>
        ) : (
          <ul className="flex flex-col divide-y divide-border overflow-hidden rounded-2xl bg-surface">
            {sortedTopUps.map(({ topUp, index }) => (
              <li key={index} className="flex min-h-14 items-center justify-between gap-3 px-4 py-2.5">
                <span className="flex min-w-0 items-center gap-2.5">
                  <MoveDot cls="receive" pending={false} />
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="text-[15px] font-medium">
                      {topUp.date ? fmtDay(topUp.date) : 'sem data'}
                    </span>
                    {topUp.reason && <span className="text-xs text-muted">{topUp.reason}</span>}
                  </span>
                </span>
                <span className="tabular shrink-0 text-[15px] whitespace-nowrap">+{fmtSats(topUp.sats)}</span>
              </li>
            ))}
          </ul>
        )}
        <p className="px-1 text-xs text-muted">Gasto do dia a dia não aparece aqui. Só a recarga.</p>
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
                  // Classe final: a correção manual vence a detecção, que
                  // vence o kind da cadeia — o mesmo resolvedor dos
                  // gráficos. Só a entrada confirmada vira botão: saída,
                  // mista, própria da cadeia e pendente continuam linha
                  // comum, sem toque morto.
                  const cls = classOf(e)
                  const manual = (asset.txLabels ?? []).find((l) => l.txid === e.txid)?.label
                  const classifiable = e.confirmed && e.kind === 'receive'
                  // Ligação do Liquid mora aqui, na linha da entrada: só
                  // entrada confirmada, só com L-BTC cadastrado, e nunca
                  // própria — veio da outra carteira, não do Liquid.
                  const linkable = e.confirmed && isInflow(e) && !!lbtc && !!onLink && !!onUnlink && cls !== 'own' && cls !== 'self'
                  const linked = linkOf(e.txid)
                  const openable = classifiable || linkable
                  const sentSats = Math.round(parseNumber(sent))
                  const feeSats = Number.isFinite(sentSats) ? sentSats - e.netSats : NaN
                  const open = openPanel === e.txid
                  const pendingLines =
                    open && pending !== null
                      ? consequenceLines(e, cls, pending === 'clear' ? autoClassOf(e) : pending)
                      : []
                  const row = (
                    <>
                      <span className="flex min-w-0 items-center gap-2.5">
                        <MoveDot cls={cls} pending={!e.confirmed} />
                        <span className="flex min-w-0 flex-col gap-0.5">
                          <span className="text-[15px] font-medium">{EVENT_LABEL[cls]}</span>
                          <span className="text-xs text-muted">
                            {e.confirmed && e.time
                              ? new Date(e.time * 1000).toLocaleDateString('pt-BR')
                              : 'sem confirmação'}
                            {linked && ' · do Liquid'}
                            {manual && ' · editado por você'}
                          </span>
                        </span>
                      </span>
                      <span className="tabular shrink-0 text-[15px] whitespace-nowrap">
                        {e.netSats > 0 ? '+' : ''}
                        {fmtSats(e.netSats)}
                      </span>
                    </>
                  )
                  return (
                    <li key={e.txid} className="flex flex-col">
                      {openable ? (
                        <button
                          type="button"
                          onClick={() => togglePanel(e)}
                          aria-expanded={open}
                          className="flex min-h-14 w-full items-center justify-between gap-3 px-4 py-2.5 text-left"
                        >
                          {row}
                        </button>
                      ) : (
                        <div className="flex min-h-14 items-center justify-between gap-3 px-4 py-2.5">{row}</div>
                      )}
                      {openable && open && (
                        <div className="flex flex-col gap-2 px-4 pb-4">
                          {linked ? (
                            <div className="flex flex-col gap-2 rounded-xl bg-surface-2 p-3">
                              <p className="text-sm">
                                Do Liquid · {fmtSats(linked.sats)} enviados · taxa {fmtSats(linked.feeSats)}.
                              </p>
                              <button
                                type="button"
                                onClick={() => {
                                  onUnlink?.(e.txid)
                                  setOpenPanel(null)
                                }}
                                className="h-11 rounded-xl border border-border text-sm"
                              >
                                Desfazer marcação
                              </button>
                            </div>
                          ) : (
                            <>
                              {classifiable && (
                                <div className="flex flex-col gap-1 rounded-xl bg-surface-2 p-3">
                                  <p className="px-3 pt-1 text-sm font-medium">O que foi isto?</p>
                                  {LABEL_OPTIONS.map(([label, text]) => (
                                    <button
                                      key={label}
                                      type="button"
                                      aria-pressed={cls === label}
                                      onClick={() => chooseLabel(e, label)}
                                      className="flex min-h-11 w-full items-center justify-between gap-6 rounded-xl px-3 text-left text-[15px] font-medium"
                                    >
                                      {text}
                                      {cls === label && <Check size={16} className="text-primary" aria-hidden />}
                                    </button>
                                  ))}
                                  {manual && (
                                    <button
                                      type="button"
                                      onClick={() => chooseClear(e)}
                                      className="flex min-h-11 w-full items-center rounded-xl px-3 text-left text-[15px] text-muted"
                                    >
                                      Voltar ao automático
                                    </button>
                                  )}
                                  {pending !== null && (
                                    <div className="flex flex-col gap-2 px-3 pt-1 pb-1">
                                      {pendingLines.map((line) => (
                                        <p key={line} className="text-sm text-muted">
                                          {line}
                                        </p>
                                      ))}
                                      <div className="flex gap-3">
                                        <button
                                          type="button"
                                          onClick={() => confirmPending(e)}
                                          className="h-11 flex-1 rounded-xl bg-primary text-sm font-medium text-primary-foreground"
                                        >
                                          Confirmar
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => setPending(null)}
                                          className="h-11 flex-1 rounded-xl border border-border text-sm"
                                        >
                                          Cancelar
                                        </button>
                                      </div>
                                    </div>
                                  )}
                                </div>
                              )}
                              {linkable && (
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
                            </>
                          )}
                        </div>
                      )}
                    </li>
                  )
                })}
              </ul>
              {shown.some((e) => e.confirmed && e.kind === 'receive') && (
                <p className="px-1 text-xs text-muted">Toque numa entrada para corrigir a classificação.</p>
              )}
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
              {sourceShown ? asset.source : maskSource(asset.source)}
            </p>
            {(asset.addressCount || asset.scanCache?.fullScanAt) && (
              <p className="text-xs text-muted">
                {asset.addressCount ? `${asset.addressCount} endereços consultados` : ''}
                {asset.addressCount && asset.scanCache?.fullScanAt ? ' · ' : ''}
                {asset.scanCache?.fullScanAt &&
                  `varredura completa ${relativeTime(asset.scanCache.fullScanAt)}`}
              </p>
            )}
            {/* Oculto, nem Revelar nem Copiar: revelar por baixo do olho
                desfaria o ocultar, e copiar sem revelar copiaria às cegas. */}
            {!hidden && (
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
                {sourceShown && (
                  <button
                    type="button"
                    onClick={copySource}
                    className="flex h-11 flex-1 items-center justify-center gap-2 rounded-xl border border-border text-sm font-medium"
                  >
                    <Copy className="size-4" aria-hidden />
                    Copiar
                  </button>
                )}
              </div>
            )}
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
