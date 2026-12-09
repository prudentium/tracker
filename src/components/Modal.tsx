import { useEffect, useRef, type ReactNode } from 'react'
import { X } from 'lucide-react'

interface Props {
  title: string
  /** Disco da moeda no cabeçalho, quando a folha é de um ativo só. */
  icon?: ReactNode
  onClose: () => void
  children: ReactNode
}

/** Diálogo nativo (<dialog>) em formato de bottom sheet no mobile. */
export default function Modal({ title, icon, onClose, children }: Props) {
  const ref = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const d = ref.current
    if (d && !d.open) d.showModal()
  }, [])

  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      aria-label={title}
      className="m-0 mt-auto max-h-[90dvh] w-full max-w-none overflow-y-auto rounded-t-[14px] bg-surface p-0 text-foreground backdrop:bg-black/60 sm:m-auto sm:max-w-md sm:rounded-[14px]"
    >
      <div className="flex flex-col gap-4 p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
        <div className="mx-auto -mt-2 h-1 w-9 rounded-full bg-border" aria-hidden />
        <header className="flex items-center justify-between">
          <h2 className="flex min-w-0 items-center gap-2.5 text-[20px] font-semibold tracking-[-0.01em]">
            {icon}
            <span className="truncate">{title}</span>
          </h2>
          <button type="button" onClick={onClose} aria-label="Fechar" className="-mr-2 grid size-11 place-items-center text-muted">
            <X className="size-5" />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  )
}
