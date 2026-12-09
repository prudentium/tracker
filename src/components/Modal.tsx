import { useEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react'
import { X } from 'lucide-react'

interface Props {
  title: string
  /** Disco da moeda no cabeçalho, quando a folha é de um ativo só. */
  icon?: ReactNode
  /**
   * `large` é o detent grande do iOS: altura fixa perto do topo e rolagem
   * interna, para conteúdo que muda de tamanho (formulário de ativo, lista
   * de entradas) não fazer a folha saltar. Folha curta e estável fica `auto`.
   */
  size?: 'auto' | 'large'
  /** Há alteração não salva: fechar pede confirmação, por qualquer caminho. */
  dirty?: boolean
  /** Rodapé fora da rolagem (Salvar sempre à mão), quando houver. */
  footer?: ReactNode
  onClose: () => void
  children: ReactNode
}

/**
 * Quanto a folha acompanha o dedo. Para cima quase nada (já está no topo);
 * com alteração não salva, resistência, como a folha do iOS que não quer
 * fechar: o gesto avisa antes da pergunta, e um xpub colado não some por
 * um deslize distraído.
 */
export function sheetOffset(dy: number, dirty: boolean): number {
  if (dy < 0) return Math.max(dy * 0.1, -8)
  return dirty ? dy * 0.35 : dy
}

/** Soltou: fecha se arrastou o bastante, ou se jogou para baixo. */
export function shouldDismiss(dy: number, velocity: number, height: number): boolean {
  return dy > Math.min(160, height * 0.25) || (dy > 24 && velocity > 0.5)
}

/** Diálogo nativo (<dialog>) em formato de folha do iOS. */
export default function Modal({ title, icon, size = 'auto', dirty = false, footer, onClose, children }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  const [offset, setOffset] = useState(0)
  const [dragging, setDragging] = useState(false)
  const drag = useRef<{ y: number; points: { y: number; t: number }[] } | null>(null)
  const closing = useRef(false)

  useEffect(() => {
    const d = ref.current
    if (!d || d.open) return
    d.showModal()
    // O <dialog> foca sozinho o primeiro botão, que era o X: daí o quadrado
    // azul do Safari ao abrir. O foco começa na folha (ou no campo marcado),
    // e o anel de foco continua existindo para quem navega por teclado.
    const first = d.querySelector<HTMLElement>('[data-autofocus]') ?? d
    first.focus({ preventScroll: true })
  }, [])

  function requestClose() {
    if (closing.current) return
    if (dirty && !window.confirm('Descartar as alterações?')) {
      setOffset(0)
      return
    }
    onClose()
  }

  // Arrasto só pela alça e pelo cabeçalho, nunca pelo conteúdo: a rolagem
  // interna e os campos ficam em paz, sem disputa de gesto.
  function onPointerDown(e: PointerEvent<HTMLDivElement>) {
    if ((e.target as HTMLElement).closest('button')) return
    drag.current = { y: e.clientY, points: [{ y: e.clientY, t: e.timeStamp }] }
    setDragging(true)
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  function onPointerMove(e: PointerEvent<HTMLDivElement>) {
    const d = drag.current
    if (!d) return
    d.points = [...d.points.filter((p) => e.timeStamp - p.t < 100), { y: e.clientY, t: e.timeStamp }]
    setOffset(sheetOffset(e.clientY - d.y, dirty))
  }

  function onPointerUp(e: PointerEvent<HTMLDivElement>) {
    const d = drag.current
    drag.current = null
    setDragging(false)
    if (!d) return
    const dy = e.clientY - d.y
    const first = d.points[0]
    const velocity = first && e.timeStamp > first.t ? (e.clientY - first.y) / (e.timeStamp - first.t) : 0
    const height = ref.current?.offsetHeight ?? 0
    if (!shouldDismiss(dy, velocity, height)) return setOffset(0)
    if (dirty) return requestClose()
    // Termina o movimento que o dedo começou, em vez de sumir no meio.
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return onClose()
    closing.current = true
    setOffset(height)
    window.setTimeout(onClose, 240)
  }

  function onPointerCancel() {
    drag.current = null
    setDragging(false)
    setOffset(0)
  }

  const style = {
    transform: offset ? `translateY(${offset}px)` : undefined,
    // O véu clareia junto com o arrasto, como no iOS.
    '--sheet-backdrop': String(0.6 * Math.max(0, 1 - Math.max(0, offset) / 400)),
  } as CSSProperties

  return (
    <dialog
      ref={ref}
      tabIndex={-1}
      onCancel={(e) => {
        e.preventDefault()
        requestClose()
      }}
      aria-label={title}
      style={style}
      className={`sheet m-0 mt-auto w-full max-w-none flex-col overflow-hidden rounded-t-[14px] bg-surface p-0 text-foreground open:flex sm:m-auto sm:max-w-md sm:rounded-[14px] ${
        size === 'large' ? 'sheet-large' : ''
      } ${dragging ? '' : 'motion-safe:transition-transform motion-safe:duration-300 motion-safe:ease-[cubic-bezier(0.32,0.72,0,1)]'}`}
    >
      <div
        className="shrink-0 touch-none px-5 pt-2"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
      >
        <div className="mx-auto h-1 w-9 rounded-full bg-border" aria-hidden />
        <header className="flex min-h-14 items-center justify-between">
          <h2 className="flex min-w-0 items-center gap-2.5 text-[20px] font-semibold tracking-[-0.01em]">
            {icon}
            <span className="truncate">{title}</span>
          </h2>
          {/* Círculo cinza discreto, o fechar do iOS: vidro laranja chamaria
              mais atenção que o conteúdo, e laranja cheio aqui é Bitcoin.
              O alvo continua 44px, o círculo dentro é menor. */}
          <button type="button" onClick={requestClose} aria-label="Fechar" className="-mr-2 grid size-11 shrink-0 place-items-center">
            <span className="grid size-[30px] place-items-center rounded-full bg-surface-2 text-muted">
              <X className="size-4" strokeWidth={2.75} />
            </span>
          </button>
        </header>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pt-2 pb-5 [scroll-padding-bottom:1.25rem]">
        {children}
      </div>
      {footer && (
        <div className="shrink-0 border-t border-border px-5 pt-3 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
          {footer}
        </div>
      )}
      {!footer && <div className="shrink-0 pb-[env(safe-area-inset-bottom)]" aria-hidden />}
    </dialog>
  )
}
