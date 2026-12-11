/**
 * Geometria do gráfico próprio, sem React e sem biblioteca.
 *
 * A regra que importa é de honestidade, não de desenho: `null` é buraco e
 * buraco nunca vira ponte. Cada trecho contínuo é um caminho próprio, ponto
 * isolado continua ponto (quem desenha mostra o marcador).
 */

export interface XY {
  x: number
  y: number
}

/** Escala linear de um domínio para pixels; domínio de um valor só centra. */
export function scale(value: number, domain: [number, number], range: [number, number]): number {
  const [d0, d1] = domain
  const [r0, r1] = range
  if (d1 === d0) return (r0 + r1) / 2
  return r0 + ((value - d0) / (d1 - d0)) * (r1 - r0)
}

/** Faixa vertical com folga; série chata não cola na borda. */
export function paddedDomain(values: (number | null)[]): [number, number] {
  const present = values.filter((v): v is number => v !== null && Number.isFinite(v))
  if (!present.length) return [0, 1]
  const min = Math.min(...present)
  const max = Math.max(...present)
  const pad = max > min ? (max - min) * 0.08 : Math.max(Math.abs(max) * 0.05, 1)
  return [Math.max(0, min - pad), max + pad]
}

const n = (v: number) => Math.round(v * 100) / 100

/** Trechos contínuos: um `null` fecha o trecho, nunca é atravessado. */
export function segments(points: (XY | null)[]): XY[][] {
  const out: XY[][] = []
  let current: XY[] = []
  for (const p of points) {
    if (p) current.push(p)
    else if (current.length) {
      out.push(current)
      current = []
    }
  }
  if (current.length) out.push(current)
  return out
}

/** Linhas retas entre dias vizinhos com dado; sem suavização inventada. */
export function linePath(points: (XY | null)[]): string {
  return segments(points)
    .filter((s) => s.length > 1)
    .map((s) => s.map((p, i) => `${i ? 'L' : 'M'}${n(p.x)} ${n(p.y)}`).join(' '))
    .join(' ')
}


/** Área sob a linha, trecho a trecho, até a base. */
export function areaPath(points: (XY | null)[], baseline: number): string {
  return segments(points)
    .filter((s) => s.length > 1)
    .map((s) => {
      const top = s.map((p, i) => `${i ? 'L' : 'M'}${n(p.x)} ${n(p.y)}`).join(' ')
      return `${top} L${n(s[s.length - 1].x)} ${n(baseline)} L${n(s[0].x)} ${n(baseline)} Z`
    })
    .join(' ')
}

/**
 * Degraus (série de sats): o nível do dia vale até o próximo dia, e só aí
 * salta. Horizontal até o próximo x, depois vertical — nunca diagonal,
 * que fingiria acumulação gradual entre dois dias sem movimento.
 */
export function stepPath(points: (XY | null)[]): string {
  return segments(points)
    .filter((s) => s.length > 1)
    .map((s) => {
      let d = `M${n(s[0].x)} ${n(s[0].y)}`
      for (let i = 1; i < s.length; i++) d += ` H${n(s[i].x)} V${n(s[i].y)}`
      return d
    })
    .join(' ')
}

/** Área sob os degraus, trecho a trecho, até a base. */
export function stepAreaPath(points: (XY | null)[], baseline: number): string {
  return segments(points)
    .filter((s) => s.length > 1)
    .map((s) => {
      let d = `M${n(s[0].x)} ${n(s[0].y)}`
      for (let i = 1; i < s.length; i++) d += ` H${n(s[i].x)} V${n(s[i].y)}`
      return `${d} L${n(s[s.length - 1].x)} ${n(baseline)} L${n(s[0].x)} ${n(baseline)} Z`
    })
    .join(' ')
}

/**
 * Ponto mais perto do dedo; empate fica com o último.
 */
export function nearestIndex(xs: number[], x: number): number {
  let best = 0
  for (let i = 1; i < xs.length; i++) {
    if (Math.abs(xs[i] - x) <= Math.abs(xs[best] - x)) best = i
  }
  return best
}
