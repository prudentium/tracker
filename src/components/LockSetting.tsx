const OPTIONS = [
  { min: 0, label: 'Ao sair' },
  { min: 1, label: '1 min' },
  { min: 5, label: '5 min' },
  { min: 15, label: '15 min' },
]

interface Props {
  value: number
  onChange: (min: number) => void
}

export default function LockSetting({ value, onChange }: Props) {
  return (
    <section aria-labelledby="lock-title" className="flex flex-col gap-2">
      <h2 id="lock-title" className="section-title">
        Bloqueio
      </h2>
      <div className="flex flex-col gap-3 rounded-xl bg-surface p-4">
        <p className="text-[17px]">Bloquear depois de sair do app</p>
        <div role="radiogroup" aria-labelledby="lock-title" className="grid grid-cols-4 gap-1 rounded-xl bg-background p-1">
          {OPTIONS.map((o) => (
            <button
              key={o.min}
              type="button"
              role="radio"
              aria-checked={value === o.min}
              onClick={() => onChange(o.min)}
              className={`min-h-11 rounded-lg text-[15px] ${value === o.min ? 'bg-surface-2 font-semibold' : 'text-muted'}`}
            >
              {o.label}
            </button>
          ))}
        </div>
      </div>
      <p className="px-1 text-xs text-muted">
        Quanto maior o tempo, mais o app fica aberto se alguém pegar seu celular desbloqueado. Se o iPhone encerrar o app em segundo plano, ele bloqueia de qualquer forma.
      </p>
    </section>
  )
}
