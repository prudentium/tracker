import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Check, ChevronDown } from 'lucide-react'

interface Props<T extends string> {
  value: T
  options: [T, string][]
  onChange: (v: T) => void
  label: string
  /** Só os testes abrem o menu sem tocar: na tela ele nasce fechado. */
  defaultOpen?: boolean
}

/**
 * Período como tocar-e-escolher, não como pílula: cinco opções lado a
 * lado roubavam ~240 px da linha da leitura e o texto do cabeçalho
 * quebrava por baixo da pílula. Um botão compacto com o período atual
 * e uma seta deixa a leitura respirar — e a pílula segmentada fica
 * onde ela é o padrão certo: nas escolhas binárias (Preço|Sats, US$/sats).
 *
 * Alvo mínimo de 44 pt no botão e em cada opção; tocar fora fecha
 * (um véu transparente cobre a tela enquanto o menu está aberto, e um
 * toque nele só fecha — o dedo seguinte já volta a deslizar no gráfico).
 * Esc fecha e devolve o foco ao botão; setas andam entre as opções.
 * O menu é um suspenso pequeno, não uma folha: nada cobre o gráfico
 * além dele, e ele some no primeiro toque fora.
 */
export default function PeriodMenu<T extends string>({ value, options, onChange, label, defaultOpen = false }: Props<T>) {
  const [open, setOpen] = useState(defaultOpen)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const current = options.find(([v]) => v === value)?.[1] ?? options[0][1]

  useEffect(() => {
    if (!open) return
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false)
        triggerRef.current?.focus()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open ])

  function onMenuKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    e.preventDefault()
    const buttons = [...(menuRef.current?.querySelectorAll('button') ?? [])]
    if (!buttons.length) return
    const currentIndex = buttons.indexOf(document.activeElement as HTMLButtonElement)
    const next = (currentIndex + (e.key === 'ArrowDown' ? 1 : buttons.length - 1)) % buttons.length
    buttons[next]?.focus()
  }

  return (
    <div className="relative z-20 shrink-0">
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`${label}: ${current}`}
        onClick={() => setOpen((o) => !o)}
        className="glass relative z-20 flex min-h-11 items-center gap-1 rounded-full px-4 text-[13px] font-medium text-foreground"
      >
        {current}
        <ChevronDown size={14} className={`text-muted transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden />
      </button>
      {open && (
        <>
          {/* Véu transparente: um toque fora só fecha o menu. Ele fica
              abaixo do botão e do menu (z-10 contra z-20), para o botão
              continuar clicável e fechar pelo segundo toque nele. */}
          <div className="fixed inset-0 z-10" aria-hidden onPointerDown={() => setOpen(false)} />
          <div
            ref={menuRef}
            role="menu"
            aria-label={label}
            onKeyDown={onMenuKeyDown}
            className="glass absolute right-0 z-20 mt-1 min-w-32 rounded-2xl p-1"
          >
            {options.map(([v, text]) => (
              <button
                key={v}
                type="button"
                role="menuitemradio"
                aria-checked={value === v}
                onClick={() => {
                  onChange(v)
                  setOpen(false)
                  triggerRef.current?.focus()
                }}
                className="flex min-h-11 w-full items-center justify-between gap-6 rounded-xl px-3 text-left text-[15px] font-medium text-foreground"
              >
                {text}
                {value === v && <Check size={16} className="text-primary" aria-hidden />}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  )
}
