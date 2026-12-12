import { describe, expect, it } from 'vitest'
import { MAX_TOPUPS, addLightningTopUp, adjustLightningBalance, formatTopUpNotice, lightningTopUp } from './lightning'
import type { Asset } from './types'

// Tudo inventado: nenhum saldo de ninguém.
const ln: Asset = { id: 'ln1', kind: 'lightning', label: 'Lightning', quantity: 0.0015 }

describe('recarga de Lightning', () => {
  it('soma ao saldo e registra com data e motivo', () => {
    const r = addLightningTopUp(ln, 50_000, '2026-12-12', 'da BlueWallet')
    expect(r).toEqual({
      asset: {
        ...ln,
        quantity: 0.002,
        topUps: [{ date: '2026-12-12', sats: 50_000, reason: 'da BlueWallet' }],
      },
    })
  })

  it('sem data fica sem data — nunca hoje inventado; motivo vazio some', () => {
    const r = addLightningTopUp(ln, 10_000, undefined, '  ')
    if ('error' in r) throw new Error(r.error)
    expect(r.asset.topUps).toEqual([{ sats: 10_000 }])
    expect(r.asset.quantity).toBe(0.0016)
  })

  it('recargas acumulam na lista, em ordem', () => {
    const first = addLightningTopUp(ln, 10_000, '2026-12-01')
    if ('error' in first) throw new Error(first.error)
    const second = addLightningTopUp(first.asset, 20_000, '2026-12-12', 'recebido')
    if ('error' in second) throw new Error(second.error)
    expect(second.asset.topUps).toEqual([
      { date: '2026-12-01', sats: 10_000 },
      { date: '2026-12-12', sats: 20_000, reason: 'recebido' },
    ])
    expect(second.asset.quantity).toBe(0.0018)
  })

  it('recusa sats inválidos e ativo que não é Lightning, sem mudar nada', () => {
    expect(addLightningTopUp(ln, 0)).toEqual({ error: 'Sats da recarga inválidos' })
    expect(addLightningTopUp(ln, -5)).toEqual({ error: 'Sats da recarga inválidos' })
    expect(addLightningTopUp(ln, 1.5)).toEqual({ error: 'Sats da recarga inválidos' })
    expect(addLightningTopUp({ ...ln, kind: 'lbtc' }, 1000)).toEqual({ error: 'Ativo não é Lightning' })
  })

  it('motivo longo é aparado no teto', () => {
    expect(lightningTopUp(1000, undefined, 'x'.repeat(80)).reason).toHaveLength(40)
  })

  it('a lista respeita o teto, largando as mais antigas', () => {
    const full: Asset = {
      ...ln,
      topUps: Array.from({ length: MAX_TOPUPS }, (_, i) => ({ sats: i + 1 })),
    }
    const r = addLightningTopUp(full, 999)
    if ('error' in r) throw new Error(r.error)
    expect(r.asset.topUps).toHaveLength(MAX_TOPUPS)
    expect(r.asset.topUps?.at(-1)).toEqual({ sats: 999 })
    expect(r.asset.topUps?.[0]).toEqual({ sats: 2 })
  })
})

describe('ajustar saldo de Lightning', () => {
  it('só o número muda: sem data, sem registro novo', () => {
    const withTopUp: Asset = { ...ln, topUps: [{ date: '2026-12-01', sats: 50_000 }] }
    const r = adjustLightningBalance(withTopUp, 142_000)
    expect(r).toEqual({ asset: { ...withTopUp, quantity: 0.00142 } })
  })

  it('zerar é válido; negativo e fracionário não', () => {
    expect(adjustLightningBalance(ln, 0)).toEqual({ asset: { ...ln, quantity: 0 } })
    expect(adjustLightningBalance(ln, -1)).toEqual({ error: 'Saldo inválido' })
    expect(adjustLightningBalance(ln, 1.5)).toEqual({ error: 'Saldo inválido' })
    expect(adjustLightningBalance({ ...ln, kind: 'depix' }, 1000)).toEqual({ error: 'Ativo não é Lightning' })
  })
})

describe('confirmação da recarga', () => {
  it('com data e sem data', () => {
    expect(formatTopUpNotice(50_000, '2026-12-12')).toBe('Registrado: +50.000 sats · 12 dez')
    expect(formatTopUpNotice(50_000, undefined)).toBe('Registrado: +50.000 sats · sem data')
  })
})
