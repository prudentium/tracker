import { useRef, useState, type PointerEvent } from 'react'

/**
 * Arrasto da pílula de vidro, como nos controles do iOS: ela acompanha o
 * dedo e encaixa na opção mais perto ao soltar. Toque simples continua
 * sendo o clique do botão (teclado e leitor de tela não dependem disto);
 * só depois de alguns pixels o arrasto assume. `touch-action: pan-y`
 * deixa a rolagem vertical da página em paz.
 */
export function usePillDrag(count: number, index: number, onIndex: (i: number) => void) {
  const ref = useRef<HTMLDivElement>(null)
  const [dragX, setDragX] = useState<number | null>(null)
  const start = useRef<{ x: number; moved: boolean } | null>(null)

  const clampX = (clientX: number) => {
    const r = ref.current?.getBoundingClientRect()
    if (!r) return null
    const w = r.width / count
    return Math.min(Math.max(clientX - r.left - w / 2, 0), r.width - w)
  }

  const handlers = {
    onPointerDown: (e: PointerEvent<HTMLDivElement>) => {
      start.current = { x: e.clientX, moved: false }
    },
    onPointerMove: (e: PointerEvent<HTMLDivElement>) => {
      if (!start.current) return
      if (!start.current.moved && Math.abs(e.clientX - start.current.x) < 5) return
      start.current.moved = true
      ref.current?.setPointerCapture(e.pointerId)
      setDragX(clampX(e.clientX))
    },
    onPointerUp: (e: PointerEvent<HTMLDivElement>) => {
      const moved = start.current?.moved
      start.current = null
      setDragX(null)
      const r = ref.current?.getBoundingClientRect()
      if (!moved || !r) return
      const i = Math.min(count - 1, Math.max(0, Math.floor(((e.clientX - r.left) / r.width) * count)))
      onIndex(i)
    },
    onPointerCancel: () => {
      start.current = null
      setDragX(null)
    },
  }

  return {
    ref,
    handlers,
    dragging: dragX !== null,
    pillStyle: {
      width: `${100 / count}%`,
      transform: dragX !== null ? `translateX(${dragX}px)` : `translateX(${index * 100}%)`,
    },
  }
}

export const pillClass = (dragging: boolean) =>
  `absolute inset-y-0 rounded-full border border-white/15 bg-white/15 shadow-[inset_0_1px_0_rgb(255_255_255/0.25),0_4px_14px_rgb(0_0_0/0.35)] ${
    dragging ? '' : 'motion-safe:transition-transform motion-safe:duration-300 motion-safe:ease-[cubic-bezier(0.32,0.72,0,1)]'
  }`

interface Props<T extends string> {
  value: T
  options: [T, string][]
  onChange: (v: T) => void
  label: string
}

/** Segmentado de vidro com pílula arrastável; uma opção só, como no iOS. */
export default function Segmented<T extends string>({ value, options, onChange, label }: Props<T>) {
  const index = Math.max(0, options.findIndex(([v]) => v === value))
  const { ref, handlers, dragging, pillStyle } = usePillDrag(options.length, index, (i) => onChange(options[i][0]))

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return
    e.preventDefault()
    const next = (index + (e.key === 'ArrowRight' ? 1 : options.length - 1)) % options.length
    onChange(options[next][0])
    ref.current?.querySelectorAll('button')[next]?.focus()
  }

  return (
    <div role="group" aria-label={label} className="glass shrink-0 rounded-full p-1">
      {/* biome-ignore lint/a11y/noStaticElementInteractions: arrasto é enfeite; os botões dentro são o controle de verdade */}
      <div
        ref={ref}
        {...handlers}
        onKeyDown={onKeyDown}
        className="relative grid touch-pan-y"
        style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
      >
        <span aria-hidden className={pillClass(dragging)} style={pillStyle} />
        {options.map(([v, text]) => (
          <button
            key={v}
            type="button"
            aria-pressed={value === v}
            onClick={() => onChange(v)}
            className={`relative min-h-11 rounded-full px-3.5 text-[13px] font-medium whitespace-nowrap ${value === v ? 'text-foreground' : 'text-muted'}`}
          >
            {text}
          </button>
        ))}
      </div>
    </div>
  )
}
