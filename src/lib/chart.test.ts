import { describe, expect, it } from 'vitest'
import { areaPath, linePath, nearestIndex, paddedDomain, scale, segments, stepAreaPath, stepPath } from './chart'

describe('geometria do gráfico', () => {
  it('escala, inclusive domínio de um valor só', () => {
    expect(scale(5, [0, 10], [0, 100])).toBe(50)
    expect(scale(5, [0, 10], [100, 0])).toBe(50)
    expect(scale(7, [7, 7], [0, 100])).toBe(50)
  })

  it('domínio com folga, sem descer abaixo de zero', () => {
    expect(paddedDomain([null])).toEqual([0, 1])
    expect(paddedDomain([1000, null])).toEqual([950, 1050])
    expect(paddedDomain([0, 100])[0]).toBe(0)
    expect(paddedDomain([100, 200])[1]).toBeGreaterThan(200)
  })

  it('buraco nunca vira ponte: cada trecho é um caminho', () => {
    const pts = [{ x: 0, y: 10 }, { x: 10, y: 0 }, null, { x: 30, y: 5 }, { x: 40, y: 5 }, null, { x: 60, y: 1 }]
    expect(segments(pts).map((s) => s.length)).toEqual([2, 2, 1])
    // Ponto isolado não vira linha (o marcador é de quem desenha).
    expect(linePath(pts)).toBe('M0 10 L10 0 M30 5 L40 5')
    expect(areaPath(pts, 20)).toBe('M0 10 L10 0 L10 20 L0 20 Z M30 5 L40 5 L40 20 L30 20 Z')
  })


  it('o dedo escolhe o ponto mais perto; empate fica com o último', () => {
    expect(nearestIndex([0, 100, 110, 300], 104)).toBe(1)
    expect(nearestIndex([0, 100, 110, 300], 108)).toBe(2)
    expect(nearestIndex([50, 50, 300], 50)).toBe(1)
    expect(nearestIndex([0, 100], -40)).toBe(0)
    expect(nearestIndex([0, 100], 999)).toBe(1)
  })

  it('degraus: horizontal até o próximo dia, depois vertical', () => {
    const pts = [{ x: 0, y: 10 }, { x: 10, y: 0 }, { x: 20, y: 5 }]
    // Diagonal fingiria acumulação gradual entre dois dias sem movimento.
    expect(stepPath(pts)).toBe('M0 10 H10 V0 H20 V5')
    expect(stepAreaPath(pts, 20)).toBe('M0 10 H10 V0 H20 V5 L20 20 L0 20 Z')
    // Buraco não vira ponte nem degrau: um ponto só não é linha.
    expect(stepPath([{ x: 0, y: 10 }, null, { x: 20, y: 5 }])).toBe('')
    expect(stepAreaPath([{ x: 0, y: 10 }, null, { x: 20, y: 5 }], 20)).toBe('')
  })

  it('degraus: o último nível estende até a borda direita, sem ponte sobre buraco', () => {
    const pts = [{ x: 0, y: 10 }, { x: 10, y: 0 }, { x: 20, y: 5 }]
    // Sem a extensão, o último degrau morre no último ponto, colado na
    // borda, com cara de cortado: o nível vale até o fim do gráfico.
    expect(stepPath(pts, 30)).toBe('M0 10 H10 V0 H20 V5 H30')
    expect(stepAreaPath(pts, 20, 30)).toBe('M0 10 H10 V0 H20 V5 H30 L30 20 L0 20 Z')
    // Sem endX, nada muda; com endX atrás do último ponto, nada muda.
    expect(stepPath(pts)).toBe('M0 10 H10 V0 H20 V5')
    expect(stepPath(pts, 15)).toBe('M0 10 H10 V0 H20 V5')
    // Só o último trecho estende: um trecho anterior não pode atravessar
    // o buraco que vem depois dele.
    const comBuraco = [{ x: 0, y: 10 }, { x: 10, y: 0 }, null, { x: 30, y: 5 }, { x: 40, y: 5 }]
    expect(stepPath(comBuraco, 50)).toBe('M0 10 H10 V0 M30 5 H40 V5 H50')
    expect(stepAreaPath(comBuraco, 20, 50)).toBe('M0 10 H10 V0 L10 20 L0 20 Z M30 5 H40 V5 H50 L50 20 L30 20 Z')
  })
})
