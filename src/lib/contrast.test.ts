import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// O apagado é texto sobre os fundos do app — preto, surface e surface-2 —
// e tem de ler pelo menos 4,5:1 no pior deles (surface-2). O teste lê o
// token do index.css e trava o número: trocar o tom sem medir quebra aqui.
function luminance(hex: string): number {
  const f = (i: number) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * f(1) + 0.7152 * f(3) + 0.0722 * f(5)
}

function ratio(a: string, b: string): number {
  const x = luminance(a)
  const y = luminance(b)
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}

describe('contraste do texto apagado', () => {
  it('muted ≥ 4,5:1 sobre preto, surface e surface-2', () => {
    const css = readFileSync(fileURLToPath(new URL('../index.css', import.meta.url)), 'utf8')
    const token = (name: string) => {
      const m = css.match(new RegExp(`--color-${name}:\\s*(#[0-9a-f]{6})`))
      if (!m) throw new Error(`token --color-${name} não encontrado no index.css`)
      return m[1]
    }
    const muted = token('muted')
    for (const bg of ['background', 'surface', 'surface-2']) {
      expect(ratio(muted, token(bg))).toBeGreaterThanOrEqual(4.5)
    }
  })
})
