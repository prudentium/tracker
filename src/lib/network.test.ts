import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchUsdcBalance } from './base'
import { readJson } from './net'
import { fetchHistory, fetchPrices } from './prices'

// Respostas quebradas inventadas, nunca dado de ninguém.
const json = (x: unknown) => new Response(JSON.stringify(x))
const serve = (handler: (url: string) => Response) =>
  vi.stubGlobal('fetch', vi.fn(async (url: string) => handler(String(url))))

afterEach(() => vi.unstubAllGlobals())

describe('rede: teto de tamanho', () => {
  it('recusa corpo gigante e JSON quebrado, com erro dito', async () => {
    await expect(readJson(new Response(`"${'x'.repeat(100)}"`), 50, 'grande', 'inválido')).rejects.toThrow('grande')
    await expect(readJson(new Response('não é json'), 1000, 'grande', 'inválido')).rejects.toThrow('inválido')
    await expect(readJson(json({ ok: 1 }), 1000, 'grande', 'inválido')).resolves.toEqual({ ok: 1 })
  })
})

describe('preços: fronteira', () => {
  const good = { bitcoin: { brl: 500_000, usd: 100_000 }, 'usd-coin': { brl: 5, usd: 1 } }

  it('exige as quatro cotações, finitas e dentro do teto', async () => {
    serve(() => json(good))
    expect((await fetchPrices()).btc.usd).toBe(100_000)
    for (const bad of [
      { bitcoin: { brl: 500_000 }, 'usd-coin': { brl: 5, usd: 1 } },
      { bitcoin: { brl: 500_000, usd: null }, 'usd-coin': { brl: 5, usd: 1 } },
      { bitcoin: { brl: 500_000, usd: -1 }, 'usd-coin': { brl: 5, usd: 1 } },
      { bitcoin: { brl: 500_000, usd: '100000' }, 'usd-coin': { brl: 5, usd: 1 } },
      { bitcoin: { brl: 500_000, usd: 1e13 }, 'usd-coin': { brl: 5, usd: 1 } },
      { bitcoin: { brl: 500_000, usd: 100_000 } },
      null,
    ]) {
      serve(() => json(bad))
      await expect(fetchPrices()).rejects.toThrow('inválida')
    }
  })

  it('série torta falha; câmbio quebrado não derruba o BTC nem o cache', async () => {
    const day = Date.UTC(2026, 11, 9)
    const previous = {
      fetchedAt: '2026-12-08T12:00:00.000Z',
      btcBrl: [['2026-12-08', 490_000]] as [string, number][],
      btcUsd: [] as [string, number][],
      usdcBrl: [['2026-12-08', 5]] as [string, number][],
    }
    serve((url) => json(url.includes('bitcoin') ? { prices: [[day, 100_000]] } : { prices: [[day, -5]] }))
    const r = await fetchHistory(undefined, previous)
    expect(r.history.btcUsd).toHaveLength(1)
    expect(r.history.usdcBrl).toEqual(previous.usdcBrl)
    expect(r.history.btcBrl).toEqual(previous.btcBrl)
    expect(r.fxError).toContain('inválida')

    for (const prices of [[[day, 0]], [['ontem', 100_000]], [[Date.UTC(2000, 0, 1), 100_000]], [[day]], [], 'muitos']) {
      serve(() => json({ prices }))
      await expect(fetchHistory()).rejects.toThrow('inválida')
    }
  })
})

describe('Base: fronteira', () => {
  const addr = `0x${'1'.repeat(40)}`

  it('aceita uint256 e recusa resultado torto ou gigante', async () => {
    serve(() => json({ jsonrpc: '2.0', id: 1, result: '0x5f5e100' }))
    expect(await fetchUsdcBalance(addr)).toBe(100)
    serve(() => json({ result: '0x' }))
    expect(await fetchUsdcBalance(addr)).toBe(0)
    for (const bad of [{ result: 100 }, { result: 'cem' }, { result: `0x${'f'.repeat(65)}` }, {}, null]) {
      serve(() => json(bad))
      await expect(fetchUsdcBalance(addr)).rejects.toThrow('inválida')
    }
    serve(() => json({ result: `0x${'f'.repeat(64)}` }))
    await expect(fetchUsdcBalance(addr)).rejects.toThrow('limites')
  })

  it('erro do RPC vira frase nossa, nunca texto cru gigante no cofre', async () => {
    serve(() => json({ error: { code: -32000, message: 'x'.repeat(5000) } }))
    await expect(fetchUsdcBalance(addr)).rejects.toThrow('RPC da Base recusou a consulta')
  })
})
