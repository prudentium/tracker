import { describe, expect, it } from 'vitest'
import { buildCsv } from './export'
import type { VaultData } from './types'

// Tudo inventado: nenhum saldo ou ativo de ninguém.
const data: VaultData = {
  version: 1,
  assets: [
    { id: '1', kind: 'btc-onchain', label: 'Frio', quantity: 0.5, avgPriceBrl: 0, avgPriceUsd: 80_000 },
    { id: '2', kind: 'lbtc', label: 'L-BTC', quantity: 0.1, avgPriceBrl: 0 },
    { id: '3', kind: 'usdc-base', label: 'USDC', quantity: 1000, avgPriceBrl: 0 },
    { id: '4', kind: 'depix', label: 'DePix', quantity: 500, avgPriceBrl: 0 },
  ],
  snapshots: [{ date: '2026-12-09', brl: 1000, usd: 200, sats: 200_000, btcSats: 100_000 }],
  settings: { hideBalances: false },
  prices: {
    btc: { brl: 500_000, usd: 100_000 },
    usdc: { brl: 5, usd: 1 },
    updatedAt: '2026-12-09T12:00:00.000Z',
  },
}

describe('export: CSV sem custo nem L/P', () => {
  it('cabeçalho e linhas sem as colunas de L/P; sats só para BTC', () => {
    const csv = buildCsv(data)
    const lines = csv.replace(/^\uFEFF/, '').split('\r\n')
    expect(lines[0]).toBe('Ativo;Tipo;Quantidade;Unidade;Valor (USD);Sats')
    expect(lines[0]).not.toContain('Preço médio')
    expect(lines[0]).not.toContain('Custo')
    expect(lines[0]).not.toContain('L/P')
    expect(lines[0]).not.toContain('Equivalente')
    // BTC com sats; USDC e DePix com a célula vazia, nunca 0.
    expect(lines[1]).toContain(';50000000')
    expect(lines[2]).toContain(';10000000')
    expect(lines[3]).toMatch(/;1000,00;$/)
    expect(lines[4]).toMatch(/;100,00;$/)
    // TOTAL com valor e sats; snapshots ficam como estão.
    expect(lines[5]).toContain('TOTAL;;;;61100,00;61100000')
    expect(lines[7]).toBe('Data;Patrimônio (BRL);Patrimônio (USD);Sats')
    expect(lines[8]).toBe('2026-12-09;1000,00;200,00;200000')
  })

  it('sem preços, valor e sats vazios, nunca 0,00', () => {
    const { prices: _p, ...semPrecos } = data
    const csv = buildCsv(semPrecos)
    const lines = csv.replace(/^\uFEFF/, '').split('\r\n')
    expect(lines[1]).toMatch(/;0,50000000;BTC;;$/)
    expect(lines[5]).toBe('TOTAL;;;;;')
  })
})
