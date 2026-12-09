import { Settings, Target, Wallet } from 'lucide-react'

export type Tab = 'carteira' | 'acumulo' | 'ajustes'

export const TABS: { id: Tab; label: string; Icon: typeof Wallet }[] = [
  { id: 'carteira', label: 'Carteira', Icon: Wallet },
  { id: 'acumulo', label: 'Acúmulo', Icon: Target },
  { id: 'ajustes', label: 'Ajustes', Icon: Settings },
]

interface Props {
  tab: Tab
  onTab: (t: Tab) => void
}

/**
 * Barra de abas embaixo, translúcida, acima da área segura do iPhone.
 * As folhas são <dialog> (camada superior do navegador), então ficam acima
 * dela sem z-index. Trocar de aba não desliza: no iOS, aba troca e pronto.
 */
export default function TabBar({ tab, onTab }: Props) {
  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return
    e.preventDefault()
    const i = TABS.findIndex((t) => t.id === tab)
    const next = TABS[(i + (e.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length]
    onTab(next.id)
    document.getElementById(`tab-${next.id}`)?.focus()
  }

  return (
    <nav
      aria-label="Seções"
      className="shrink-0 border-t border-border/60 bg-background/85 pb-[env(safe-area-inset-bottom)] backdrop-blur"
    >
      <div role="tablist" aria-label="Seções" onKeyDown={onKeyDown} className="mx-auto grid w-full max-w-xl grid-cols-3 px-2">
        {TABS.map(({ id, label, Icon }) => {
          const active = tab === id
          return (
            <button
              key={id}
              id={`tab-${id}`}
              type="button"
              role="tab"
              aria-selected={active}
              aria-controls={`painel-${id}`}
              tabIndex={active ? 0 : -1}
              onClick={() => onTab(id)}
              className={`flex min-h-14 flex-col items-center justify-center gap-0.5 pt-1.5 pb-1 ${active ? 'text-primary' : 'text-muted'}`}
            >
              <Icon className="size-6" aria-hidden strokeWidth={active ? 2.2 : 1.8} />
              <span className="text-[11px] leading-tight font-medium">{label}</span>
            </button>
          )
        })}
      </div>
    </nav>
  )
}
