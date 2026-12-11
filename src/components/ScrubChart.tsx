import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { areaPath, linePath, nearestIndex, scale, segments, stepAreaPath, stepPath, type XY } from '../lib/chart'

export interface ChartSeries {
  /** Valores alinhados com `xs`; `null` é buraco, nunca zero. */
  values: (number | null)[]
  color: string
  /** Marcador em todo ponto, não só nos isolados. */
  dots?: boolean
  /** Opacidade da área sob a série; ausente, sem área. */
  fill?: number
  /** Degraus em vez de linha: o nível do dia vale até o próximo dia. */
  step?: boolean
}

export interface ChartMarker {
  /** Índice em `xs` onde o marcador mora. */
  index: number
  /** Valor da linha naquele ponto; marcador sem linha não existe. */
  value: number
  r: number
  fill: string
  stroke: string
  strokeWidth?: number
}

interface Props {
  /** Posição de cada ponto no tempo (ms), em ordem. */
  xs: number[]
  series: ChartSeries[]
  /** Marcas sobre a linha (ex.: entradas e saídas), na ordem de desenho. */
  markers?: ChartMarker[]
  /**
   * Linha horizontal de referência (ex.: preço médio), com rótulo à direita.
   * Nunca amplia o domínio: fora da faixa, vira só o rótulo na borda com
   * seta — esticar o eixo até caber achataria a linha do período.
   */
  reference?: { value: number; label: string }
  yDomain: [number, number]
  formatTick: (t: number) => string
  selected: number | null
  onSelect: (i: number | null) => void
  label: string
  /** O que o leitor de tela ouve do ponto escolhido (ou o resumo). */
  valueText: string
  height?: number
  /** Trocar isto (ex.: período) faz a linha nova entrar em fade, sem remontar o gráfico nem perder a largura medida. */
  fadeKey?: string
}

const PAD_X = 8
const PAD_TOP = 10
const PAD_BOTTOM = 24

/**
 * Gráfico próprio em SVG com o dedo deslizando, como no app de Bolsa do iOS:
 * arrastar na horizontal escolhe o ponto mais perto e a leitura em cima
 * acompanha; tocar também escolhe, e a escolha fica depois de soltar, para
 * dar para ler sem o dedo na frente.
 *
 * A rolagem vertical não é sequestrada: `touch-action: pan-y` entrega o
 * gesto vertical ao navegador, e o scrubbing só assume depois de um
 * movimento horizontal claro. Sem animação nenhuma — o ponto segue o dedo,
 * então `prefers-reduced-motion` não tem o que desligar no gesto; o fade
 * de período mora no CSS, dentro de no-preference. Teclado anda
 * com as setas, Home/End vão às pontas e Esc limpa.
 */
export default function ScrubChart({ xs, series, markers = [], reference, yDomain, formatTick, selected, onSelect, label, valueText, height = 192, fadeKey }: Props) {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(360)
  // Atualização pode encurtar a série com um ponto escolhido: fora do intervalo é nenhum.
  const sel = selected !== null && selected >= 0 && selected < xs.length ? selected : null
  const gesture = useRef<{ x: number; y: number; state: 'pending' | 'active' | 'dead' } | null>(null)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(() => setWidth(el.clientWidth || 360))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // Degraus: o último nível vale até a borda direita do gráfico. Sem a
  // folga, o último ponto cola na borda e o degrau final morre ali, com
  // cara de cortado. A folga é só de desenho (5% do intervalo): os ticks
  // continuam no domínio dos dados, para o último rótulo não virar um dia
  // futuro. A vista de preço não muda — sem série de degraus, o domínio
  // fica exatamente como estava.
  const span = (xs[xs.length - 1] ?? 1) - (xs[0] ?? 0)
  const isStep = series.some((s) => s.step)
  const xDomain: [number, number] = [xs[0] ?? 0, (xs[xs.length - 1] ?? 1) + (isStep ? span * 0.05 : 0)]
  const px = (t: number) => scale(t, xDomain, [PAD_X, width - PAD_X])
  const py = (v: number) => scale(v, yDomain, [height - PAD_BOTTOM, PAD_TOP])
  const pixelXs = xs.map(px)
  const coords = (s: ChartSeries): (XY | null)[] => s.values.map((v, i) => (v === null ? null : { x: pixelXs[i], y: py(v) }))

  const pick = (clientX: number) => {
    const r = ref.current?.getBoundingClientRect()
    if (r && xs.length) onSelect(nearestIndex(pixelXs, clientX - r.left))
  }

  function onPointerDown(e: PointerEvent<HTMLDivElement>) {
    if (e.pointerType === 'mouse') {
      gesture.current = { x: e.clientX, y: e.clientY, state: 'active' }
      ref.current?.setPointerCapture(e.pointerId)
      pick(e.clientX)
      return
    }
    gesture.current = { x: e.clientX, y: e.clientY, state: 'pending' }
  }

  function onPointerMove(e: PointerEvent<HTMLDivElement>) {
    const g = gesture.current
    if (!g || g.state === 'dead') return
    if (g.state === 'pending') {
      const dx = Math.abs(e.clientX - g.x)
      const dy = Math.abs(e.clientY - g.y)
      // Vertical primeiro é rolagem: o gráfico desiste deste gesto.
      if (dy > 8 && dy >= dx) {
        g.state = 'dead'
        return
      }
      if (dx < 8 || dx <= dy) return
      g.state = 'active'
      ref.current?.setPointerCapture(e.pointerId)
    }
    pick(e.clientX)
  }

  function onPointerUp(e: PointerEvent<HTMLDivElement>) {
    // Toque parado também escolhe o dia; arrasto vertical já morreu antes.
    if (gesture.current?.state === 'pending') pick(e.clientX)
    gesture.current = null
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const last = xs.length - 1
    const current = sel ?? last
    const next =
      e.key === 'ArrowLeft' ? Math.max(0, current - 1)
      : e.key === 'ArrowRight' ? Math.min(last, current + 1)
      : e.key === 'Home' ? 0
      : e.key === 'End' ? last
      : undefined
    if (e.key === 'Escape') {
      onSelect(null)
      return
    }
    if (next === undefined) return
    e.preventDefault()
    onSelect(next)
  }

  // Ticks no domínio dos dados (nunca no domínio estendido dos degraus,
  // para o último rótulo não virar um dia futuro). Rótulo repetido não
  // desenha: mês+ano num intervalo de três semanas repetia "nov 26" três
  // vezes seguidas. O formato certo para intervalo curto é escolhido em
  // Chart.tsx; aqui fica a rede de segurança para qualquer vista.
  const tickValues = [0, 1, 2, 3].map((i) => (xs[0] ?? 0) + (span * i) / 3)
  const tickLabels = tickValues.map(formatTick)
  const ticks = tickValues.filter((_, i) => i === 0 || tickLabels[i] !== tickLabels[i - 1])
  const shownLabels = ticks.map((t) => formatTick(t))
  const selX = sel === null ? undefined : pixelXs[sel]
  // Referência dentro da faixa ganha a linha; fora, só o rótulo encostado na
  // borda para onde ela está. O rótulo mora acima da linha, ou abaixo quando
  // ela cola no topo, para nunca sair do SVG.
  const refY = reference ? py(reference.value) : 0
  const refInside = !!reference && reference.value >= yDomain[0] && reference.value <= yDomain[1]
  const refBelow = !!reference && reference.value < yDomain[0]

  return (
    <div
      ref={ref}
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={Math.max(0, xs.length - 1)}
      aria-valuenow={sel ?? Math.max(0, xs.length - 1)}
      aria-valuetext={valueText}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => {
        gesture.current = null
      }}
      onKeyDown={onKeyDown}
      className="w-full touch-pan-y rounded-xl select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      style={{ height }}
    >
      <svg width={width} height={height} aria-hidden className="block">
        <g key={fadeKey} className={fadeKey ? 'chart-fade' : undefined}>
        {series.map((s, i) => {
          const pts = coords(s)
          const present = pts.filter((p): p is XY => p !== null)
          const isolated = segments(pts).filter((seg) => seg.length === 1).map((seg) => seg[0])
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: séries são fixas por gráfico, nunca reordenam
            <g key={i}>
              {s.fill !== undefined && (
                <path d={s.step ? stepAreaPath(pts, height - PAD_BOTTOM, width - PAD_X) : areaPath(pts, height - PAD_BOTTOM)} fill={s.color} fillOpacity={s.fill} />
              )}
              <path
                d={s.step ? stepPath(pts, width - PAD_X) : linePath(pts)}
                fill="none"
                stroke={s.color}
                strokeWidth={2}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
              {(s.dots ? present : isolated).map((p, j) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: pontos da série, ordem do tempo
                <circle key={j} cx={p.x} cy={p.y} r={2.5} fill={s.color} />
              ))}
            </g>
          )
        })}
        {markers.map((m, i) =>
          pixelXs[m.index] === undefined ? null : (
            <circle
              // biome-ignore lint/suspicious/noArrayIndexKey: marcadores em ordem do tempo
              key={i}
              cx={pixelXs[m.index]}
              cy={py(m.value)}
              // Dia escolhido: o marcador cresce para não sumir atrás do
              // círculo laranja do dedo, desenhado depois e por cima.
              r={m.r + (sel === m.index ? 2 : 0)}
              fill={m.fill}
              stroke={m.stroke}
              strokeWidth={(m.strokeWidth ?? 2) + (sel === m.index ? 1 : 0)}
            />
          ),
        )}
        {reference && (
          <g>
            {refInside && (
              <line
                x1={PAD_X}
                x2={width - PAD_X}
                y1={refY}
                y2={refY}
                stroke="var(--color-muted)"
                strokeWidth={1}
                strokeDasharray="4 4"
              />
            )}
            <text
              x={width - PAD_X}
              y={refInside ? (refY < PAD_TOP + 14 ? refY + 14 : refY - 4) : refBelow ? height - PAD_BOTTOM - 4 : PAD_TOP + 10}
              textAnchor="end"
              fontSize={11}
              fill="var(--color-muted)"
            >
              {refInside ? reference.label : `${reference.label} ${refBelow ? '↓' : '↑'}`}
            </text>
          </g>
        )}
        </g>
        {selX !== undefined && (
          <g>
            <line x1={selX} x2={selX} y1={PAD_TOP - 4} y2={height - PAD_BOTTOM} stroke="var(--color-border)" strokeWidth={1} />
            {series.map((s, i) => {
              const v = sel === null ? null : s.values[sel]
              return v === null || v === undefined ? null : (
                // biome-ignore lint/suspicious/noArrayIndexKey: séries fixas
                <circle key={i} cx={selX} cy={py(v)} r={5} fill={s.color} stroke="var(--color-background)" strokeWidth={2} />
              )
            })}
          </g>
        )}
        {ticks.map((t, i) => (
          <text
            // biome-ignore lint/suspicious/noArrayIndexKey: rótulos do eixo, ordem do tempo
            key={i}
            x={px(t)}
            y={height - 6}
            textAnchor={i === 0 ? 'start' : i === ticks.length - 1 ? 'end' : 'middle'}
            fontSize={11}
            fill="var(--color-muted)"
          >
            {shownLabels[i]}
          </text>
        ))}
      </svg>
    </div>
  )
}
