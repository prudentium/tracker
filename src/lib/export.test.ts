import { describe, expect, it } from 'vitest'
import { buildCsv } from './export'
import type { VaultData } from './types'

// Tudo inventado: nenhum saldo ou ativo de ninguém.
const data: VaultData = {
  version: 1,
  assets: [
    { id: '1', kind: 'btc-onchain', label: 'Frio', quantity: 0.5, avgPriceUsd: 80_000 },
    { id: '2', kind: 'lbtc', label: 'L-BTC', quantity: 0.1 },
    { id: '3', kind: 'usdc-base', label: 'USDC', quantity: 1000 },
    { id: '4', kind: 'depix', label: 'DePix', quantity: 500 },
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
    expect(lines[0]).toBe('Ativo;Tipo;Quantidade;Unidade;Valor (USD);Sats;Cobertura')
    expect(lines[0]).not.toContain('Preço médio')
    expect(lines[0]).not.toContain('Custo')
    expect(lines[0]).not.toContain('L/P')
    expect(lines[0]).not.toContain('Equivalente')
    // BTC com sats; USDC e DePix com a célula vazia, nunca 0.
    expect(lines[1]).toContain(';50000000;sem dados')
    expect(lines[2]).toContain(';10000000;')
    expect(lines[3]).toMatch(/;1000,00;;$/)
    expect(lines[4]).toMatch(/;100,00;;$/)
    // TOTAL com valor e sats; a cobertura diz que o on-chain não foi conferido.
    expect(lines[5]).toContain('TOTAL;;;;61100,00;61100000;Sem cobertura total de 1')
    // Seção de snapshots sem BRL: USD é a régua única.
    expect(lines[7]).toBe('Data;Patrimônio (USD);Sats')
    expect(lines[8]).toBe('2026-12-09;200,00;200000')
    expect(csv).not.toContain('BRL')
  })

  it('Lightning fora do TOTAL, com linha própria Para gastar logo depois', () => {
    const comLn: VaultData = {
      ...data,
      assets: [...data.assets, { id: '5', kind: 'lightning', label: 'Lightning', quantity: 0.0015 }],
    }
    const csv = buildCsv(comLn)
    const lines = csv.replace(/^\uFEFF/, '').split('\r\n')
    // A linha do ativo continua lá, com o valor dele.
    expect(lines[5]).toContain('Lightning;Lightning;0,00150000;BTC;150,00;150000;')
    // O TOTAL não muda: 61100,00 / 61100000, sem os 150 do Lightning.
    expect(lines[6]).toContain('TOTAL;;;;61100,00;61100000;Sem cobertura total de 1')
    // Logo depois, a linha que fecha a conta: TOTAL + Para gastar = soma das linhas.
    expect(lines[7]).toBe('Para gastar (Lightning);Lightning;0,00150000;BTC;150,00;150000;')
  })

  it('sem preços, a linha Para gastar tem valor e sats vazios, nunca 0,00', () => {
    const { prices: _p, ...semPrecos } = data
    const comLn: VaultData = {
      ...semPrecos,
      assets: [...data.assets, { id: '5', kind: 'lightning', label: 'Lightning', quantity: 0.0015 }],
    }
    const csv = buildCsv(comLn)
    const lines = csv.replace(/^\uFEFF/, '').split('\r\n')
    expect(lines[7]).toBe('Para gastar (Lightning);Lightning;0,00150000;BTC;;;')
  })

  it('sem preços, valor e sats vazios, nunca 0,00', () => {
    const { prices: _p, ...semPrecos } = data
    const csv = buildCsv(semPrecos)
    const lines = csv.replace(/^\uFEFF/, '').split('\r\n')
    expect(lines[1]).toMatch(/;0,50000000;BTC;;;sem dados$/)
    expect(lines[5]).toBe('TOTAL;;;;;;Sem cobertura total de 1')
  })

  it('cobertura: completa, parcial e sem dados por ativo; total agregado', () => {
    const complete: VaultData = {
      ...data,
      assets: [
        {
          id: '1', kind: 'btc-onchain', label: 'Frio', quantity: 0.5,
          txHistory: { source: 'x', counts: [{ ref: '0/0', chain: 1, mempool: 0, chainSats: 50_000_000, complete: true }], events: [{ txid: 'a'.repeat(64), kind: 'receive', netSats: 50_000_000, inSats: 50_000_000, outSats: 0, feeSats: 0, confirmed: true, time: 1_700_000_000, refs: ['0/0'] }] },
        },
        {
          id: '2', kind: 'btc-onchain', label: 'Quente', quantity: 0.1,
          txHistory: { source: 'y', counts: [{ ref: '0/0', chain: 2, mempool: 0, chainSats: 10_000_000, complete: false }], events: [{ txid: 'b'.repeat(64), kind: 'receive', netSats: 10_000_000, inSats: 10_000_000, outSats: 0, feeSats: 0, confirmed: true, time: 1_700_000_000, refs: ['0/0'] }] },
        },
      ],
    }
    const lines = buildCsv(complete).replace(/^\uFEFF/, '').split('\r\n')
    expect(lines[1]).toContain(';completa')
    expect(lines[2]).toContain(';parcial')
    expect(lines[3]).toContain('TOTAL;;;;60000,00;60000000;Sem cobertura total de 1')
  })

  it('cobertura completa em tudo: o total diz isso; sem on-chain, sem ressalva', () => {
    const allComplete: VaultData = {
      ...data,
      assets: [
        {
          id: '1', kind: 'btc-onchain', label: 'Frio', quantity: 0.5,
          txHistory: { source: 'x', counts: [{ ref: '0/0', chain: 1, mempool: 0, chainSats: 50_000_000, complete: true }], events: [{ txid: 'a'.repeat(64), kind: 'receive', netSats: 50_000_000, inSats: 50_000_000, outSats: 0, feeSats: 0, confirmed: true, time: 1_700_000_000, refs: ['0/0'] }] },
        },
      ],
    }
    const lines = buildCsv(allComplete).replace(/^\uFEFF/, '').split('\r\n')
    expect(lines[2]).toContain('TOTAL;;;;50000,00;50000000;cobertura completa')
    const noOnchain: VaultData = { ...data, assets: [{ id: '3', kind: 'usdc-base', label: 'USDC', quantity: 1000 }] }
    const lines2 = buildCsv(noOnchain).replace(/^\uFEFF/, '').split('\r\n')
    // Sem on-chain, a ressalva fica vazia — mas os sats do total incluem o USDC convertido.
    expect(lines2[2]).toBe('TOTAL;;;;1000,00;1000000;')
  })
})
