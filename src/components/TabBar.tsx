import { Settings, Target, Wallet } from 'lucide-react'
import { pillClass, usePillDrag } from './Segmented'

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
 * Pílula flutuante de vidro sobre a rolagem, no espírito do iOS atual; o conteúdo passa por baixo, senão não há desfoque para ver.
 * As folhas são <dialog> (camada superior do navegador), então ficam acima
 * dela sem z-index. Trocar de aba não desliza: no iOS, aba troca e pronto.
 */
export default function TabBar({ tab, onTab }: Props) {
  const index = TABS.findIndex((t) => t.id === tab)
  const { ref, handlers, dragging, pillStyle } = usePillDrag(TABS.length, index, (i) => onTab(TABS[i].id))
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
      className="glass absolute inset-x-4 bottom-[calc(env(safe-area-inset-bottom)/2+10px)] z-20 mx-auto max-w-md rounded-full p-1.5"
    >
      <div ref={ref} {...handlers} role="tablist" aria-label="Seções" onKeyDown={onKeyDown} className="relative grid touch-pan-y grid-cols-3">
        {/* Pílula da aba ativa: desliza no toque e acompanha o dedo no arrasto. */}
        <span aria-hidden className={pillClass(dragging)} style={pillStyle} />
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
              className={`relative flex min-h-14 flex-col items-center justify-center gap-0.5 rounded-full ${active ? 'text-primary' : 'text-muted'}`}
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
