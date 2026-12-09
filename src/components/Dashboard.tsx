import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ChevronRight, Eye, EyeOff, Lock, Plus, RefreshCw, ShieldCheck } from 'lucide-react'
import type { CryptoSession } from '../lib/crypto'
import { breakdown, buildSeries, refreshAll, totals, valueAsset, type RefreshProgress } from '../lib/portfolio'
import type { Asset, VaultData } from '../lib/types'
import Summary from './Summary'
import Breakdown from './Breakdown'
import Goals from './Goals'
import LockSetting from './LockSetting'
import RefreshSetting from './RefreshSetting'
import Chart from './Chart'
import AssetList from './AssetList'
import AssetForm from './AssetForm'
import AssetDetail from './AssetDetail'
import DataActions from './DataActions'
import PnlSheet from './PnlSheet'
import Privacy from './Privacy'
import TabBar, { TABS, type Tab } from './TabBar'

interface Props {
  data: VaultData
  session: CryptoSession
  onChange: (d: VaultData) => void
  onReplace: (s: CryptoSession, d: VaultData) => void
  onChangePassword: (currentPassword: string, newPassword: string) => Promise<void>
  onLock: () => void
}

export default function Dashboard({ data, session, onChange, onReplace, onChangePassword, onLock }: Props) {
  const [refreshing, setRefreshing] = useState(false)
  const [progress, setProgress] = useState<RefreshProgress | null>(null)
  const abort = useRef<AbortController | null>(null)
  const [errors, setErrors] = useState<string[]>([])
  const [editing, setEditing] = useState<Asset | 'new' | null>(null)
  const [pnlId, setPnlId] = useState<string | null>(null)
  const [tab, setTab] = useState<Tab>('carteira')
  const [privacy, setPrivacy] = useState(false)
  const [detailId, setDetailId] = useState<string | null>(null)
  // Uma rolagem só na casca, com a posição de cada tela guardada: voltar a
  // uma aba encontra o lugar onde ela estava, como no iOS.
  const scrollRef = useRef<HTMLElement>(null)
  const scrollTops = useRef<Record<string, number>>({})
  // Vidro do cabeçalho só com conteúdo embaixo dele (ver .glass-bar): no
  // topo de qualquer tela, transparente e nítido. A folga de 4px evita
  // ligar e desligar no elástico do fim da rolagem.
  const [scrolled, setScrolled] = useState(false)
  // Detalhe tem rolagem própria; a da Carteira fica onde estava ao voltar.
  const view = tab === 'carteira' && detailId ? `ativo-${detailId}` : tab === 'ajustes' && privacy ? 'privacidade' : tab
  useLayoutEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollTops.current[view] ?? 0
    setScrolled((scrollRef.current?.scrollTop ?? 0) > 4)
  }, [view])

  function selectTab(t: Tab) {
    if (t === tab) {
      // Tocar na aba atual volta à raiz dela e ao topo, gesto do iOS.
      setPrivacy(false)
      setDetailId(null)
      scrollTops.current[t] = 0
      scrollRef.current?.scrollTo({ top: 0 })
      setScrolled(false)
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
  const vals = useMemo(() => data.assets.map((a) => valueAsset(a, data.prices, data.history)), [data.assets, data.prices, data.history])
  const total = useMemo(() => totals(vals), [vals])
  const series = useMemo(() => buildSeries(data), [data])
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

  function saveAsset(asset: Asset) {
    const exists = data.assets.some((a) => a.id === asset.id)
    onChange({ ...data, assets: exists ? data.assets.map((a) => (a.id === asset.id ? asset : a)) : [...data.assets, asset] })
    setEditing(null)
  }

  function deleteAsset(id: string) {
    onChange({ ...data, assets: data.assets.filter((a) => a.id !== id) })
    setEditing(null)
    if (detailId === id) setDetailId(null)
  }

  const toggleEquivalent = (id: string) =>
    onChange({
      ...data,
      assets: data.assets.map((a) => (a.id === id ? { ...a, inEquivalent: a.inEquivalent === false } : a)),
    })

  const setGoal = (n?: number) => onChange({ ...data, settings: { ...data.settings, goalSats: n } })
  const markBackup = () => onChange({ ...dataRef.current, settings: { ...dataRef.current.settings, lastBackupAt: new Date().toISOString() } })
  const backupAge = data.settings.lastBackupAt ? (Date.now() - new Date(data.settings.lastBackupAt).getTime()) / 864e5 : Infinity
  const needsBackup = data.assets.length > 0 && backupAge > 7
  const b = breakdown(vals)
  const btcSats = b.btc.sats

  const toggleHidden = () => onChange({ ...data, settings: { ...data.settings, hideBalances: !hidden } })

  return (
    // Casca de tela cheia (ver .app-shell: dvh no PWA do iOS sobra faixa
    // preta). Cabeçalho e pílula flutuam em vidro sobre a rolagem, com a
    // área segura de cada um; o conteúdo começa abaixo da Dynamic Island.
    <div className="app-shell relative flex flex-col overflow-hidden">
      <header className="absolute inset-x-0 top-0 z-20 pt-[env(safe-area-inset-top)]">
        {/* Camada de vidro atrás do conteúdo do cabeçalho, nunca em volta
            dele: o filtro não toca título nem ícones. Atualizando também
            liga, porque o progresso abre por cima da tela. */}
        {/* Só existe quando ligada: antes a camada ficava sempre no DOM
            (e ligava no topo na atualização automática ao abrir), com
            transição só da cor. Título e ícones não têm filtro, transform
            nem animação em lugar nenhum; esta era a única camada sobre a
            área deles. Sem ela no topo, não há o que o Safari componha. */}
        {(scrolled || refreshing) && <div aria-hidden className="glass-bar glass-bar-on absolute inset-0" />}
        <div className="relative z-10 mx-auto flex h-12 w-full max-w-xl items-center justify-between px-4">
          <h1 className="text-[17px] font-semibold">{TABS.find((t) => t.id === tab)?.label}</h1>
          <nav className="flex items-center" aria-label="Ações">
            <IconButton label={hidden ? 'Mostrar saldos' : 'Ocultar saldos'} onClick={toggleHidden}>
              {hidden ? <EyeOff className="size-5" /> : <Eye className="size-5" />}
            </IconButton>
            <IconButton label="Atualizar saldos" onClick={() => refresh()} disabled={refreshing}>
              <RefreshCw className={`size-5 ${refreshing ? 'motion-safe:animate-spin' : ''}`} />
            </IconButton>
          </nav>
        </div>
        {refreshing && (
          // Progresso na casca, visível em qualquer aba, com o cancelar junto.
          <div className="relative z-10 mx-auto flex w-full max-w-xl items-center justify-between gap-4 px-4 pb-1">
            <p className="text-xs text-muted" aria-live="polite">
              {progress
                ? `Atualizando ${progress.current} de ${progress.total}: ${progress.label}${progress.scanned ? ` (${progress.scanned} endereços)` : ''}…`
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
          setScrolled(e.currentTarget.scrollTop > 4)
        }}
        className="min-h-0 flex-1 overflow-y-auto pt-[calc(env(safe-area-inset-top)+3rem)]"
      >
        <div
          role="tabpanel"
          id={`painel-${tab}`}
          aria-labelledby={`tab-${tab}`}
          className="mx-auto flex w-full max-w-xl flex-col gap-5 px-4 pb-32"
        >
          {tab === 'carteira' && detail && (
            <AssetDetail
              val={detail}
              hasPrices={!!data.prices}
              hidden={hidden}
              onBack={() => setDetailId(null)}
              onEdit={() => setEditing(detail.asset)}
              onShowPnl={() => setPnlId(detail.asset.id)}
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

              <Summary total={total} equivalentSats={b.equivalentSats} pricesAt={data.prices?.updatedAt} hidden={hidden} />

              {errors.length > 0 && (
                <ul role="alert" className="flex flex-col gap-1 rounded-xl border border-loss/30 bg-loss/10 p-3 text-sm text-loss">
                  {errors.map((e) => (
                    <li key={e}>{e}</li>
                  ))}
                </ul>
              )}

              <Chart points={series} assets={data.assets} hidden={hidden} />

              <Breakdown vals={vals} hidden={hidden} onToggle={toggleEquivalent} />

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
                    className="glass glass-button grid size-11 shrink-0 place-items-center rounded-full text-primary motion-safe:transition-transform motion-safe:active:scale-95"
                  >
                    <Plus className="size-6" strokeWidth={3} aria-hidden />
                  </button>
                </div>
                <AssetList vals={vals} hasPrices={!!data.prices} hidden={hidden} onSelect={(a) => setDetailId(a.id)} />
              </section>
            </>
          )}

          {tab === 'acumulo' && (
            <Goals btcSats={btcSats} goal={data.settings.goalSats} snapshots={data.snapshots} hidden={hidden} onGoal={setGoal} />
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

                <DataActions data={data} session={session} onReplace={onReplace} onChangePassword={onChangePassword} onBackup={markBackup} />

                <div className="flex flex-col divide-y divide-border overflow-hidden rounded-xl bg-surface">
                  <button
                    type="button"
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
          onSave={saveAsset}
          onDelete={deleteAsset}
          onClose={() => setEditing(null)}
        />
      )}
      {pnlId && data.assets.some((a) => a.id === pnlId) && (
        <PnlSheet
          asset={data.assets.find((a) => a.id === pnlId) as Asset}
          history={data.history}
          hidden={hidden}
          onPrices={(txPrices) =>
            onChange({ ...dataRef.current, assets: dataRef.current.assets.map((a) => (a.id === pnlId ? { ...a, txPrices } : a)) })
          }
          onClose={() => setPnlId(null)}
        />
      )}
    </div>
  )
}
// Ícone na cor do título, não cinza: traço fino cinza sobre preto lê como
// fosco, ainda mais em captura comprimida. É contraste, não desfoque —
// nenhum filtro toca o cabeçalho no topo (ver .glass-bar).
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
