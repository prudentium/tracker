import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { ChevronRight, Eye, EyeOff, Lock, Plus, RefreshCw, ShieldCheck } from 'lucide-react'
import type { CryptoSession, EncryptedBlob } from '../lib/crypto'
import { removeTxLabel, setTxLabel } from '../lib/labels'
import { addLightningTopUp, adjustLightningBalance } from '../lib/lightning'
import {
  allLinkedTransfers,
  applyLbtcSave,
  debitDepix,
  deleteLbtcPurchase,
  editLbtcPurchase,
  linkLiquidTransfer,
  linkedPurchases,
  unlinkLiquidTransfer,
  type PurchasePatch,
} from '../lib/liquid'
import { btcAverage, breakdown, KIND_INFO, recordTodaySnapshot, refreshAll, totals, valueAsset, type RefreshProgress } from '../lib/portfolio'
import type { Asset, TxLabel, VaultData } from '../lib/types'
import { focusReturnTarget } from '../lib/focus'
import Summary from './Summary'
import Breakdown from './Breakdown'
import Goals from './Goals'
import Snapshot from './Snapshot'
import LockSetting from './LockSetting'
import RefreshSetting from './RefreshSetting'
import Chart from './Chart'
import AssetList from './AssetList'
import AssetForm from './AssetForm'
import AssetDetail from './AssetDetail'
import DataActions from './DataActions'
import Privacy from './Privacy'
import TabBar, { TABS, type Tab } from './TabBar'

interface Props {
  data: VaultData
  session: CryptoSession
  onChange: (d: VaultData) => void
  onReplace: (s: CryptoSession, d: VaultData, blob: EncryptedBlob, password: string) => Promise<void>
  onChangePassword: (currentPassword: string, newPassword: string) => Promise<void>
  onLock: () => void
  /** O refresh em curso, para o bloqueio abortá-lo (vive aqui, é do App). */
  refreshAbort: RefObject<AbortController | null>
  /** Uma gravação falhou: a cópia do atual é do último estado salvo. */
  saveFailed: boolean
  /** Espera a fila de gravação esvaziar, sem gravar nada. */
  onDrainSave: () => Promise<void>
  /** Aviso do desbloqueio, mostrado uma vez na faixa da home. */
  initialNotice?: string | null
}

export default function Dashboard({ data, session, onChange, onReplace, onChangePassword, onLock, refreshAbort, saveFailed, onDrainSave, initialNotice }: Props) {
  const [refreshing, setRefreshing] = useState(false)
  const [progress, setProgress] = useState<RefreshProgress | null>(null)
  const abort = refreshAbort
  const [errors, setErrors] = useState<string[]>([])
  const [editing, setEditing] = useState<Asset | 'new' | null>(null)
  const [tab, setTab] = useState<Tab>('carteira')
  const [privacy, setPrivacy] = useState(false)
  const [detailId, setDetailId] = useState<string | null>(null)
  const [snapshot, setSnapshot] = useState(false)
  // Foco de volta a quem abriu a tela que fechou: a linha do ativo ao
  // voltar do detalhe, o botão Privacidade ao voltar da Privacidade.
  // Sem rolar (o helper usa preventScroll): a rolagem já é guardada.
  const prevDetailId = useRef<string | null>(null)
  useEffect(() => {
    if (prevDetailId.current && !detailId) focusReturnTarget(`asset-${prevDetailId.current}`)
    prevDetailId.current = detailId
  }, [detailId])
  const prevPrivacy = useRef(false)
  useEffect(() => {
    if (prevPrivacy.current && !privacy) focusReturnTarget('privacy')
    prevPrivacy.current = privacy
  }, [privacy])
  const [leaving, setLeaving] = useState(false)
  const leaveTimer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(leaveTimer.current), [])
  // Confirmação transitória ao guardar uma entrada: só sats, dia e
  // DePix, para provar na hora que o digitado está certo. Some sozinha.
  // O aviso do desbloqueio (ex.: upgrade da cifra falhou) usa a mesma faixa.
  const [notice, setNotice] = useState<string | null>(initialNotice ?? null)
  const noticeTimer = useRef<number | undefined>(undefined)
  useEffect(() => {
    if (!notice) return
    noticeTimer.current = window.setTimeout(() => setNotice(null), 5000)
    return () => window.clearTimeout(noticeTimer.current)
  }, [notice])

  // Voltar desfaz o empurrão do detalhe, curto; a rolagem da Carteira só é
  // restaurada quando a tela troca de verdade. Movimento reduzido, e
  // qualquer outra saída (aba, excluir), continuam na hora.
  function closeDetail() {
    const id = detailId
    if (!id || leaving) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return setDetailId(null)
    setLeaving(true)
    leaveTimer.current = window.setTimeout(() => {
      setLeaving(false)
      setDetailId((current) => (current === id ? null : current))
    }, 180)
  }
  // Uma rolagem só na casca, com a posição de cada tela guardada: voltar a
  // uma aba encontra o lugar onde ela estava, como no iOS.
  const scrollRef = useRef<HTMLElement>(null)
  const scrollTops = useRef<Record<string, number>>({})
  // Detalhe tem rolagem própria; a da Carteira fica onde estava ao voltar.
  const view =
    tab === 'carteira' && detailId
      ? `ativo-${detailId}`
      : tab === 'acumulo' && snapshot
        ? 'snapshot'
        : tab === 'ajustes' && privacy
          ? 'privacidade'
          : tab
  useLayoutEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollTops.current[view] ?? 0
  }, [view])

  function selectTab(t: Tab) {
    if (t === tab) {
      // Tocar na aba atual volta à raiz dela e ao topo, gesto do iOS.
      setPrivacy(false)
      setLeaving(false)
      setDetailId(null)
      setSnapshot(false)
      scrollTops.current[t] = 0
      scrollRef.current?.scrollTo({ top: 0 })
      return
    }
    setTab(t)
  }
  const dataRef = useRef(data)
  dataRef.current = data
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  const hidden = data.settings.hideBalances
  const vals = useMemo(() => data.assets.map((a) => valueAsset(a, data.prices)), [data.assets, data.prices])
  const total = useMemo(() => totals(vals), [vals])
  // Médio aprox. de todos os BTC com custo, para a linha do gráfico: só
  // referência, sem L/P. Recalcula quando ativos ou séries mudam.
  const average = useMemo(() => btcAverage(data.assets, data.history), [data.assets, data.history])
  const detail = vals.find((v) => v.asset.id === detailId)

  /** Entra um ativo recém-atualizado sem desfazer edição feita no meio. */
  function mergeAsset(current: VaultData, fresh: Asset): VaultData {
    if (!fresh.source) return current
    return {
      ...current,
      assets: current.assets.map((a) =>
        a.id === fresh.id && fresh.source === a.source && fresh.scriptType === a.scriptType
          ? {
              ...a,
              quantity: fresh.quantity,
              updatedAt: fresh.updatedAt,
              error: fresh.error,
              addressCount: fresh.addressCount,
              scanCache: fresh.scanCache,
              txHistory: fresh.txHistory,
            }
          : a,
      ),
    }
  }

  async function refresh(forceFullScan = false) {
    if (refreshing) return
    const controller = new AbortController()
    abort.current = controller
    setRefreshing(true)
    setProgress(null)
    setErrors([])
    try {
      const r = await refreshAll(dataRef.current, {
        signal: controller.signal,
        forceFullScan,
        onProgress: (p) => alive.current && setProgress(p),
        // Preços e cada ativo pintam assim que chegam, sem esperar o resto.
        onPrices: (prices) => alive.current && onChange({ ...dataRef.current, prices }),
        onAsset: (fresh) => alive.current && onChange(mergeAsset(dataRef.current, fresh)),
      })
      if (!alive.current) return
      // Cancelado não traz nada de volta: um refresh iniciado antes de um
      // restore e terminado depois não pode ressuscitar preços, histórico e
      // snapshots antigos por cima do backup restaurado. O botão Cancelar
      // também não faz merge final — o que já pintou durante a corrida fica.
      if (r.cancelled) return
      // Mescla com o estado atual (o usuário pode ter editado durante a atualização).
      // Cancelado não traz snapshot novo: r.data já vem sem registrar o dia.
      let merged: VaultData = { ...dataRef.current, prices: r.data.prices, history: r.data.history, snapshots: r.data.snapshots }
      for (const fresh of r.data.assets) merged = mergeAsset(merged, fresh)
      onChange(merged)
      setErrors(r.errors)
    } finally {
      if (alive.current) {
        setRefreshing(false)
        setProgress(null)
      }
      abort.current = null
    }
  }

  // Atualiza ao abrir o app se os preços estiverem desatualizados (> 10 min).
  // biome-ignore lint/correctness/useExhaustiveDependencies: só na abertura, de propósito
  useEffect(() => {
    const age = data.prices ? Date.now() - new Date(data.prices.updatedAt).getTime() : Infinity
    if (!data.settings.manualRefreshOnly && age > 10 * 60_000) refresh()
  }, [])

  function saveAsset(asset: Asset, extra?: { depixSpent?: number; notice?: string }) {
    const exists = data.assets.some((a) => a.id === asset.id)
    const old = exists ? data.assets.find((a) => a.id === asset.id) : undefined
    // L-BTC: diminuir consome os lotes mais antigos primeiro, e o médio
    // passa a ser o custo do que restou — nunca a média de tudo que passou.
    // A série é a diária já guardada; sem ela, só o preço guardado vale.
    const saved = old ? applyLbtcSave(old, asset, data.history?.btcUsd, data.history?.usdcBrl) : asset
    let assets = exists ? data.assets.map((a) => (a.id === asset.id ? saved : a)) : [...data.assets, saved]
    // Compra de L-BTC com DePix: o débito sai no mesmo salvar que a subida
    // do L-BTC, então o patrimônio nunca conta os mesmos sats duas vezes
    // nem o DePix gasto continua lá.
    if (extra?.depixSpent && extra.depixSpent > 0) assets = debitDepix(assets, extra.depixSpent)
    const next = { ...data, assets }
    // Edição manual também é observação de hoje — se preços e automáticos
    // forem de hoje, o registro do dia acompanha, sem trabalho a mais.
    onChange(KIND_INFO[asset.kind].auto ? next : recordTodaySnapshot(next))
    setEditing(null)
    if (extra?.notice) setNotice(extra.notice)
  }

  /**
   * Marcar uma entrada como vinda do Liquid baixa o L-BTC, tudo num só
   * salvar: o patrimônio nunca conta os mesmos sats duas vezes depois de
   * marcada. Sem custo carregado e sem exigir custo conhecido. Devolve o
   * erro quando recusa.
   */
  function linkTransfer(txid: string, sentSats: number): string | undefined {
    if (!detailId) return 'Ativo não encontrado'
    const r = linkLiquidTransfer(
      dataRef.current.assets,
      detailId,
      txid,
      sentSats,
      dataRef.current.history?.btcUsd,
      dataRef.current.history?.usdcBrl,
    )
    if ('error' in r) return r.error
    onChange(recordTodaySnapshot({ ...dataRef.current, assets: r.assets }))
    return undefined
  }

  function unlinkTransfer(txid: string) {
    if (!detailId) return
    onChange(recordTodaySnapshot({ ...dataRef.current, assets: unlinkLiquidTransfer(dataRef.current.assets, detailId, txid) }))
  }

  /**
   * Corrigir a classificação de uma entrada: compra, própria carteira ou
   * recebimento. Só o rótulo muda — saldo, patrimônio e médio ficam onde
   * estavam; o gráfico de sats e o de preço leem o rótulo novo.
   */
  function relabelTransfer(txid: string, label: TxLabel) {
    if (!detailId) return
    onChange(recordTodaySnapshot({ ...dataRef.current, assets: setTxLabel(dataRef.current.assets, detailId, txid, label) }))
  }

  /** Apagar a correção: a entrada volta a ser lida pelo automático. */
  function clearLabel(txid: string) {
    if (!detailId) return
    onChange(recordTodaySnapshot({ ...dataRef.current, assets: removeTxLabel(dataRef.current.assets, detailId, txid) }))
  }

  /**
   * Corrigir uma compra do recibo: data, sats e DePix pago. Só ajuste de
   * saldos — o médio guardado não é recalculado e a linha do médio aprox.
   * só lê os lotes que restam. Devolve o erro quando recusa.
   */
  function editPurchase(index: number, patch: PurchasePatch): string | undefined {
    if (!detailId) return 'Ativo não encontrado'
    const r = editLbtcPurchase(dataRef.current.assets, detailId, index, patch)
    if ('error' in r) return r.error
    onChange(recordTodaySnapshot({ ...dataRef.current, assets: r.assets }))
    return undefined
  }

  /**
   * Apagar uma compra do recibo: o DePix volta, o L-BTC perde só o que
   * resta do lote e, se a compra alimentou uma transferência ligada, a
   * marcação é desfeita — a entrada on-chain fica como entrada comum.
   */
  function deletePurchase(index: number) {
    if (!detailId) return
    const r = deleteLbtcPurchase(dataRef.current.assets, detailId, index)
    if ('error' in r) return
    onChange(recordTodaySnapshot({ ...dataRef.current, assets: r.assets }))
  }

  /**
   * Recarga de Lightning: soma ao saldo e registra, num só salvar. Não
   * marca gráfico nenhum e não entra no total de hoje — é dinheiro para
   * gastar, mostrado à parte. Devolve o erro quando recusa.
   */
  function topUpLightning(sats: number, date?: string, reason?: string): string | undefined {
    if (!detailId) return 'Ativo não encontrado'
    const asset = dataRef.current.assets.find((a) => a.id === detailId)
    if (!asset) return 'Ativo não encontrado'
    const r = addLightningTopUp(asset, sats, date, reason)
    if ('error' in r) return r.error
    onChange(recordTodaySnapshot({
      ...dataRef.current,
      assets: dataRef.current.assets.map((a) => (a.id === detailId ? r.asset : a)),
    }))
    return undefined
  }

  /** Ajuste de saldo de Lightning: só o número, sem data e sem registro. */
  function adjustLightning(sats: number): string | undefined {
    if (!detailId) return 'Ativo não encontrado'
    const asset = dataRef.current.assets.find((a) => a.id === detailId)
    if (!asset) return 'Ativo não encontrado'
    const r = adjustLightningBalance(asset, sats)
    if ('error' in r) return r.error
    onChange(recordTodaySnapshot({
      ...dataRef.current,
      assets: dataRef.current.assets.map((a) => (a.id === detailId ? r.asset : a)),
    }))
    return undefined
  }

  function deleteAsset(id: string) {
    onChange({ ...data, assets: data.assets.filter((a) => a.id !== id) })
    setEditing(null)
    if (detailId === id) setDetailId(null)
  }

  const setGoal = (n?: number) => onChange({ ...data, settings: { ...data.settings, goalSats: n } })
  const markBackup = () => onChange({ ...dataRef.current, settings: { ...dataRef.current.settings, lastBackupAt: new Date().toISOString() } })
  const backupAge = data.settings.lastBackupAt ? (Date.now() - new Date(data.settings.lastBackupAt).getTime()) / 864e5 : Infinity
  const needsBackup = data.assets.length > 0 && backupAge > 7
  const b = breakdown(vals)
  // A meta é sobre o guardado: breakdown().btc.sats já exclui o Lightning.
  const btcSats = b.btc.sats
  // Lightning é para gastar, fora do total: o cartão mostra o saldo dele à
  // parte, em sats (não precisa de preço) e em dólar quando há preço.
  const lightningVal = vals.find((v) => v.asset.kind === 'lightning' && v.asset.quantity > 0)
  const spending = lightningVal
    ? { sats: Math.round(lightningVal.asset.quantity * 1e8), usd: data.prices ? lightningVal.valueUsd : undefined }
    : undefined

  const toggleHidden = () => onChange({ ...data, settings: { ...data.settings, hideBalances: !hidden } })

  return (
    // Casca de tela cheia (ver .app-shell: dvh no PWA do iOS sobra faixa
    // preta). Só a pílula de abas flutua sobre a rolagem.
    //
    // Cabeçalho sólido e no fluxo, de propósito. Título e ícones ficaram
    // borrados no iPhone através de três desenhos (vidro no elemento,
    // camada separada só ao rolar, véu escuro sem desfoque) — inclusive
    // no topo, onde o código anterior não punha camada, filtro, opacidade
    // nem transform nenhum sobre ele, e arrastar a tela para baixo o
    // deixava nítido. Isso livra o nosso CSS e aponta para fora dele: a
    // camada absoluta sobre a rolagem, ou a faixa que o próprio iOS
    // desfoca no topo com a barra de estado translúcida. Sem como provar
    // qual das duas aqui, saem as duas: nada sobreposto à rolagem, nenhum
    // estado de rolagem, e barra de estado preta opaca (index.html) —
    // num app preto ela não muda a cara, só para de deixar o conteúdo
    // passar por baixo da Dynamic Island. O preço: o progresso de
    // atualização empurra o conteúdo enquanto dura, em vez de flutuar.
    <div className="app-shell relative flex flex-col overflow-hidden">
      <header className="shrink-0 border-b border-white/10 bg-background pt-[env(safe-area-inset-top)]">
        <div className="mx-auto flex h-12 w-full max-w-xl items-center justify-between px-4">
          <h1 className="text-[17px] font-semibold">{TABS.find((t) => t.id === tab)?.label}</h1>
          <nav className="flex items-center" aria-label="Ações">
            <IconButton label={hidden ? 'Mostrar valores' : 'Ocultar valores'} onClick={toggleHidden}>
              {hidden ? <EyeOff className="size-5" /> : <Eye className="size-5" />}
            </IconButton>
            <IconButton label="Atualizar saldos" onClick={() => refresh()} disabled={refreshing}>
              <RefreshCw className={`size-5 ${refreshing ? 'motion-safe:animate-spin' : ''}`} />
            </IconButton>
          </nav>
        </div>
        {refreshing && (
          // Progresso na casca, visível em qualquer aba, com o cancelar junto.
          <div className="mx-auto flex w-full max-w-xl items-center justify-between gap-4 px-4 pb-1">
            <p className="text-xs text-muted" aria-live="polite">
              {progress
                ? `Atualizando ${progress.current} de ${progress.total}: ${progress.label}${progress.history ? ` (${progress.history})` : progress.scanned ? ` (${progress.scanned} endereços)` : ''}…`
                : 'Atualizando…'}
            </p>
            <button
              type="button"
              onClick={() => abort.current?.abort()}
              className="h-11 shrink-0 rounded-xl px-3 text-sm font-medium text-primary"
            >
              Cancelar
            </button>
          </div>
        )}
      </header>

      <main
        ref={scrollRef}
        onScroll={(e) => {
          scrollTops.current[view] = e.currentTarget.scrollTop
        }}
        className="min-h-0 flex-1 overflow-y-auto"
      >
        {notice && (
          <div role="status" className="mx-auto mt-3 w-full max-w-xl px-4">
            <p className="rounded-xl border border-primary/40 bg-primary/10 p-3 text-sm">{notice}</p>
          </div>
        )}
        <div
          key={view}
          role="tabpanel"
          id={`painel-${tab}`}
          aria-labelledby={`tab-${tab}`}
          className={`mx-auto flex w-full max-w-xl flex-col gap-5 px-4 pb-32 ${view === tab ? 'tab-enter' : ''}`}
        >
          {tab === 'carteira' && detail && (
            <AssetDetail
              val={detail}
              hasPrices={!!data.prices}
              hidden={hidden}
              leaving={leaving}
              onBack={closeDetail}
              onEdit={() => setEditing(detail.asset)}
              lbtc={data.assets.find((a) => a.kind === 'lbtc')}
              onLink={linkTransfer}
              onUnlink={unlinkTransfer}
              depixBalance={data.assets.find((a) => a.kind === 'depix')?.quantity}
              onEditPurchase={detail.asset.kind === 'lbtc' ? editPurchase : undefined}
              onDeletePurchase={detail.asset.kind === 'lbtc' ? deletePurchase : undefined}
              purchaseLinks={
                detail.asset.kind === 'lbtc'
                  ? linkedPurchases(detail.asset, allLinkedTransfers(data.assets))
                  : undefined
              }
              assets={data.assets}
              onRelabel={relabelTransfer}
              onClearLabel={clearLabel}
              onTopUp={detail.asset.kind === 'lightning' ? topUpLightning : undefined}
              onAdjustBalance={detail.asset.kind === 'lightning' ? adjustLightning : undefined}
            />
          )}

          {tab === 'carteira' && !detail && (
            <>
              {needsBackup && (
                <div role="status" className="flex items-center justify-between gap-3 rounded-xl border border-primary/40 bg-primary/10 p-3 text-sm">
                  <p>
                    {data.settings.lastBackupAt ? `Backup há ${Math.floor(backupAge)} dias` : 'Sem backup'}
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setPrivacy(false)
                      setTab('ajustes')
                    }}
                    className="h-11 shrink-0 rounded-xl px-2 font-medium text-primary"
                  >
                    Ajustes
                  </button>
                </div>
              )}

              <Summary
                total={total}
                pricesAt={data.prices?.updatedAt}
                // Sem preço, o total só é "Sem preço ainda" quando há saldo
                // que entra nele sem preço — Lightning não entra no total.
                unpriced={!data.prices && data.assets.some((a) => a.kind !== 'lightning' && a.quantity > 0)}
                hidden={hidden}
                spending={spending}
              />

              {errors.length > 0 && (
                <ul role="alert" className="flex flex-col gap-1 rounded-xl border border-loss/30 bg-loss/10 p-3 text-sm text-loss">
                  {errors.map((e) => (
                    <li key={e}>{e}</li>
                  ))}
                </ul>
              )}

              <Chart history={data.history} prices={data.prices} assets={data.assets} average={average} hidden={hidden} />

              <Breakdown vals={vals} hidden={hidden} hasPrices={!!data.prices} />

              <section className="flex flex-col gap-2" aria-labelledby="assets-title">
                <div className="flex items-center justify-between">
                  <h2 id="assets-title" className="px-1 text-sm font-semibold text-muted">
                    Ativos
                  </h2>
                  {/* Círculo de vidro no cabeçalho da seção, como os botões
                      das barras do iOS: 44px de toque, + laranja. Não um
                      botão flutuante laranja grande — competiria com a
                      pílula de abas, taparia a lista e um disco laranja
                      cheio já significa Bitcoin neste app. Adicionar é
                      raro; não precisa ser o maior objeto da tela. */}
                  <button
                    type="button"
                    onClick={() => setEditing('new')}
                    aria-label="Adicionar ativo"
                    className="glass-button grid size-11 shrink-0 place-items-center rounded-full text-primary motion-safe:transition-transform motion-safe:active:scale-95"
                  >
                    <Plus className="size-6" strokeWidth={3} aria-hidden />
                  </button>
                </div>
                <AssetList vals={vals} hasPrices={!!data.prices} hidden={hidden} onSelect={(a) => setDetailId(a.id)} />
              </section>
            </>
          )}

          {tab === 'acumulo' && snapshot ? (
            <Snapshot
              assets={data.assets}
              history={data.history}
              usdcUsd={data.prices ? vals.find((v) => v.asset.kind === 'usdc-base')?.valueUsd : undefined}
              hidden={hidden}
              onBack={() => setSnapshot(false)}
              onToday={() => {
                setSnapshot(false)
                setTab('carteira')
              }}
            />
          ) : (
            tab === 'acumulo' && (
              <Goals
                btcSats={btcSats}
                goal={data.settings.goalSats}
                snapshots={data.snapshots}
                hidden={hidden}
                hasLightning={!!lightningVal}
                onGoal={setGoal}
                onSnapshot={() => setSnapshot(true)}
              />
            )
          )}

          {tab === 'ajustes' &&
            (privacy ? (
              <Privacy onBack={() => setPrivacy(false)} />
            ) : (
              <>
                <RefreshSetting
                  manualOnly={!!data.settings.manualRefreshOnly}
                  refreshing={refreshing}
                  onManualOnly={(m) => onChange({ ...data, settings: { ...data.settings, manualRefreshOnly: m } })}
                  onFullScan={() => refresh(true)}
                />

                <LockSetting
                  value={data.settings.lockDelayMin ?? 0}
                  onChange={(m) => onChange({ ...data, settings: { ...data.settings, lockDelayMin: m } })}
                />

                <DataActions data={data} session={session} onReplace={onReplace} onChangePassword={onChangePassword} onBackup={markBackup} saveFailed={saveFailed} onDrainSave={onDrainSave} onNotice={(m) => setNotice(m)} />

                <div className="flex flex-col divide-y divide-border overflow-hidden rounded-xl bg-surface">
                  <button
                    type="button"
                    data-focus-return="privacy"
                    onClick={() => setPrivacy(true)}
                    className="flex h-12 items-center gap-3 px-4 text-left text-sm active:bg-surface-2"
                  >
                    <ShieldCheck className="size-4 text-muted" aria-hidden />
                    <span className="flex-1">Privacidade</span>
                    <ChevronRight className="size-4 text-muted" aria-hidden />
                  </button>
                  <button
                    type="button"
                    onClick={onLock}
                    className="flex h-12 items-center gap-3 px-4 text-left text-sm active:bg-surface-2"
                  >
                    <Lock className="size-4 text-muted" aria-hidden />
                    Bloquear agora
                  </button>
                </div>
              </>
            ))}
        </div>
      </main>

      <TabBar tab={tab} onTab={selectTab} />

      {editing && (
        <AssetForm
          initial={editing === 'new' ? undefined : editing}
          assets={data.assets}
          hidden={hidden}
          onSave={saveAsset}
          onDelete={deleteAsset}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  )
}
// Ícone na cor do título, não cinza: traço fino cinza sobre preto lê como
// fosco, ainda mais em captura comprimida.
function IconButton({
  label,
  onClick,
  disabled,
  children,
}: {
  label: string
  onClick: () => void
  disabled?: boolean
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      className="grid size-11 place-items-center rounded-xl text-foreground disabled:opacity-50"
    >
      {children}
    </button>
  )
}
