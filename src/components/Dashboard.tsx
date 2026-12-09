import { useEffect, useMemo, useRef, useState } from 'react'
import { Eye, EyeOff, Lock, Plus, RefreshCw } from 'lucide-react'
import type { CryptoSession } from '../lib/crypto'
import { relativeTime } from '../lib/format'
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
import DataActions from './DataActions'
import PnlSheet from './PnlSheet'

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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function saveAsset(asset: Asset) {
    const exists = data.assets.some((a) => a.id === asset.id)
    onChange({ ...data, assets: exists ? data.assets.map((a) => (a.id === asset.id ? asset : a)) : [...data.assets, asset] })
    setEditing(null)
  }

  function deleteAsset(id: string) {
    onChange({ ...data, assets: data.assets.filter((a) => a.id !== id) })
    setEditing(null)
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
  const btcSats = breakdown(vals).btc.sats

  const toggleHidden = () => onChange({ ...data, settings: { ...data.settings, hideBalances: !hidden } })

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-xl flex-col pt-[env(safe-area-inset-top)]">
      <header className="sticky top-0 z-10 flex items-center justify-between bg-background/90 px-4 py-2 backdrop-blur">
        <h1 className="text-[17px] font-semibold">Carteira</h1>
        <nav className="flex items-center" aria-label="Ações">
          <IconButton label={hidden ? 'Mostrar saldos' : 'Ocultar saldos'} onClick={toggleHidden}>
            {hidden ? <EyeOff className="size-5" /> : <Eye className="size-5" />}
          </IconButton>
          <IconButton label="Atualizar saldos" onClick={() => refresh()} disabled={refreshing}>
            <RefreshCw className={`size-5 ${refreshing ? 'motion-safe:animate-spin' : ''}`} />
          </IconButton>
          <IconButton label="Bloquear" onClick={onLock}>
            <Lock className="size-5" />
          </IconButton>
        </nav>
      </header>

      <main className="flex flex-1 flex-col gap-6 px-4 pb-[max(2rem,env(safe-area-inset-bottom))]">
        {needsBackup && (
          <p role="status" className="rounded-xl border border-primary/40 bg-primary/10 p-3 text-sm">
            {data.settings.lastBackupAt
              ? `Seu último backup foi há ${Math.floor(backupAge)} dias.`
              : 'Você ainda não fez backup neste aparelho.'}{' '}
            Role até "Dados" e baixe um backup cifrado.
          </p>
        )}

        <Summary total={total} hidden={hidden} />

        <div className="-mt-4 flex min-h-11 items-center justify-between gap-4">
          <p className="text-xs text-muted" aria-live="polite">
            {refreshing
              ? progress
                ? `Atualizando ${progress.current} de ${progress.total}: ${progress.label}${progress.scanned ? ` (${progress.scanned} endereços)` : ''}…`
                : 'Atualizando…'
              : `Preços atualizados ${relativeTime(data.prices?.updatedAt)}`}
          </p>
          {refreshing && (
            <button
              type="button"
              onClick={() => abort.current?.abort()}
              className="h-11 shrink-0 rounded-xl px-3 text-sm font-medium text-primary"
            >
              Cancelar
            </button>
          )}
        </div>

        {errors.length > 0 && (
          <ul role="alert" className="flex flex-col gap-1 rounded-xl border border-loss/30 bg-loss/10 p-3 text-sm text-loss">
            {errors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        )}

        <Chart points={series} hidden={hidden} />

        <Breakdown vals={vals} hidden={hidden} onToggle={toggleEquivalent} />

        <section className="flex flex-col gap-3" aria-labelledby="assets-title">
          <div className="flex items-center justify-between">
            <h2 id="assets-title" className="section-title">
              Ativos
            </h2>
            <button
              type="button"
              onClick={() => setEditing('new')}
              className="flex h-11 items-center gap-1.5 rounded-xl px-3 text-sm font-medium text-primary"
            >
              <Plus className="size-4" aria-hidden />
              Adicionar
            </button>
          </div>
          <AssetList vals={vals} totalBrl={total.brl} hasPrices={!!data.prices} hidden={hidden} onSelect={setEditing} />
        </section>

        <Goals btcSats={btcSats} goal={data.settings.goalSats} snapshots={data.snapshots} hidden={hidden} onGoal={setGoal} />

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
      </main>

      {editing && (
        <AssetForm
          initial={editing === 'new' ? undefined : editing}
          assets={data.assets}
          onSave={saveAsset}
          onDelete={deleteAsset}
          onClose={() => setEditing(null)}
          onShowPnl={(a) => {
            setEditing(null)
            setPnlId(a.id)
          }}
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
      className="grid size-11 place-items-center rounded-xl text-muted hover:text-foreground disabled:opacity-50"
    >
      {children}
    </button>
  )
}
