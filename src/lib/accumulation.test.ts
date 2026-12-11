import { describe, expect, it } from 'vitest'
import { accumulationMonths, recentPace, satsRecords } from './accumulation'
import type { Snapshot } from './types'

const snap = (date: string, btcSats?: number, byAsset?: { id: string; btcSats: number }[]): Snapshot => ({
  date,
  brl: 0,
  usd: 0,
  sats: 0,
  btcSats,
  ...(byAsset ? { byAsset } : {}),
})
const now = new Date(2026, 11, 9)

describe('acúmulo honesto', () => {
  it('mês sem registro é buraco, não zero; zero de verdade continua zero', () => {
    const months = accumulationMonths(
      [
        snap('2026-09-10', 1000, [{ id: 'a', btcSats: 1000 }]),
        snap('2026-09-30', 1500, [{ id: 'a', btcSats: 1500 }]),
        snap('2026-11-30', 1500, [{ id: 'a', btcSats: 1500 }]),
        snap('2026-12-09', 1800, [{ id: 'a', btcSats: 1800 }]),
      ],
      now,
    )
    expect(months.map((m) => m.month)).toEqual(['2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12'])
    expect(months.map((m) => m.sats)).toEqual([null, null, 500, null, 0, 300])
    expect(months[2].partial).toBe(true)
    // Novembro compara com setembro: carrega outubro junto, e diz.
    expect(months[4].gap).toBe(true)
    expect(months[5]).toMatchObject({ gap: false, partial: false, current: true })
  })

  it('queda aparece negativa e registro antigo sem sats fica fora', () => {
    const months = accumulationMonths(
      [
        snap('2026-11-30', 1500, [{ id: 'a', btcSats: 1500 }]),
        snap('2026-12-01'),
        snap('2026-12-09', 1400, [{ id: 'a', btcSats: 1400 }]),
      ],
      now,
    )
    expect(months.at(-1)?.sats).toBe(-100)
    expect(satsRecords([snap('2026-12-01'), snap('2026-12-09', 5)])).toEqual([{ date: '2026-12-09', sats: 5 }])
    expect(accumulationMonths([], now)).toEqual([])
  })

  it('carteira cadastrada no mês é abertura, não acúmulo', () => {
    const months = accumulationMonths(
      [
        snap('2026-11-30', 1000, [{ id: 'a', btcSats: 1000 }]),
        snap('2026-12-09', 1500, [{ id: 'a', btcSats: 1000 }, { id: 'b', btcSats: 500 }]),
      ],
      now,
    )
    // Dezembro: a carteira 'b' chegou com 500 sats — o mês varia zero, não +500.
    expect(months.at(-1)).toMatchObject({ sats: 0 })
    expect(months.at(-1)?.unattributed).toBeFalsy()
  })

  it('sem composição, o mês diz "sem detalhe por carteira" em vez de inventar', () => {
    const months = accumulationMonths([snap('2026-11-30', 1000), snap('2026-12-09', 1500)], now)
    expect(months.at(-1)).toMatchObject({ sats: null, unattributed: true })
    // Um só registro no mês é zero, com ou sem composição — não há variação para atribuir.
    const first = accumulationMonths([snap('2026-12-09', 1500)], now)
    expect(first.at(-1)).toMatchObject({ sats: 0, partial: true })
    expect(first.at(-1)?.unattributed).toBeFalsy()
  })

  it('ritmo é o intervalo de verdade, e menos de uma semana não é ritmo', () => {
    expect(
      recentPace([
        snap('2026-10-01', 1, [{ id: 'a', btcSats: 1 }]),
        snap('2026-11-11', 1000, [{ id: 'a', btcSats: 1000 }]),
        snap('2026-12-09', 1600, [{ id: 'a', btcSats: 1600 }]),
      ]),
    ).toEqual({
      sats: 600,
      days: 28,
      from: '2026-11-11',
      to: '2026-12-09',
    })
    expect(recentPace([snap('2026-12-07', 1000), snap('2026-12-09', 1600)])).toBeUndefined()
    expect(recentPace([snap('2026-12-09', 1600)])).toBeUndefined()
  })

  it('ritmo sem composição não existe: não há ritmo para dizer', () => {
    expect(recentPace([snap('2026-11-11', 1000), snap('2026-12-09', 1600)])).toBeUndefined()
    // Com composição, o ritmo também só conta os ativos que continuam.
    expect(
      recentPace([
        snap('2026-11-11', 1000, [{ id: 'a', btcSats: 1000 }]),
        snap('2026-12-09', 1600, [{ id: 'a', btcSats: 1000 }, { id: 'b', btcSats: 600 }]),
      ]),
    ).toEqual({ sats: 0, days: 28, from: '2026-11-11', to: '2026-12-09' })
  })
})
