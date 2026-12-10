import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchUsdcBalance } from './base'
import { readJson } from './net'
import { btcHistoryDue, fetchHistory, fetchPrices, withCurrentBtcPrice } from './prices'
import type { Asset, PriceHistory } from './types'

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

  it('série completa genérica reduz a diária; câmbio quebrado não derruba o BTC nem o cache', async () => {
    const day = Date.UTC(2026, 11, 9)
    const sec = (ms: number) => Math.floor(ms / 1000)
    const previous = {
      fetchedAt: '2026-12-08T12:00:00.000Z',
      btcBrl: [['2026-12-08', 490_000]] as [string, number][],
      btcUsd: [['2026-12-08', 99_000]] as [string, number][],
      usdcBrl: [['2026-12-08', 5]] as [string, number][],
    }
    const urls: string[] = []
    serve((url) => {
      urls.push(url)
      // Como a fonte: do mais novo para o mais velho, horas no mesmo dia.
      return json(
        url.includes('mempool.space')
          ? { prices: [
              { time: sec(day + 12 * 3600_000), USD: 101_000 },
              { time: sec(day + 11 * 3600_000), USD: 100_000 },
              { time: sec(Date.UTC(2012, 0, 2, 12)), USD: 10 },
            ], exchangeRates: {} }
          : { prices: [[day, -5]] },
      )
    })
    const r = await fetchHistory(undefined, previous)
    expect(urls[0]).toBe('https://mempool.space/api/v1/historical-price?currency=USD')
    expect(urls.join(' ')).not.toContain('timestamp')
    expect(r.btcPoints).toHaveLength(3)
    expect(r.history.btcUsd).toHaveLength(2)
    expect(r.history.btcUsd[0][0]).toBe('2012-01-02')
    expect(r.history.btcUsd.at(-1)?.[1]).toBe(101_000)
    expect(r.history.btcFetchedAt).toBeTruthy()
    expect(r.history.usdcBrl).toEqual(previous.usdcBrl)
    expect(r.history.btcBrl).toEqual(previous.btcBrl)
    expect(r.history.fetchedAt).toBe(previous.fetchedAt)
    expect(r.fxError).toContain('inválida')
  })

  it('série torta, limite e série encolhida mantêm o cache bom, com erro dito', async () => {
    const sec = Math.floor(Date.UTC(2026, 11, 9, 12) / 1000)
    const previous: PriceHistory = {
      fetchedAt: '2026-12-08T12:00:00.000Z',
      btcFetchedAt: '2026-12-08T12:00:00.000Z',
      btcBrl: [],
      btcUsd: [['2012-01-02', 10], ['2026-12-08', 99_000]],
      usdcBrl: [['2026-12-08', 5]],
    }
    for (const prices of [
      [{ time: sec, USD: 0 }],
      [{ time: 'ontem', USD: 100_000 }],
      [{ time: Math.floor(Date.UTC(2000, 0, 1) / 1000), USD: 100_000 }],
      [{ time: sec, USD: 100_000 }, { time: sec, USD: 100_001 }],
      [{ time: sec }],
      [],
      'muitos',
    ]) {
      serve(() => json({ prices }))
      const r = await fetchHistory(undefined, previous, { btc: true, fx: false })
      expect(r.btcError).toContain('inválida')
      expect(r.history.btcUsd).toEqual(previous.btcUsd)
      expect(r.history.btcFetchedAt).toBe(previous.btcFetchedAt)
      expect(r.btcPoints).toBeUndefined()
    }
    serve(() => new Response('devagar', { status: 429 }))
    const limited = await fetchHistory(undefined, previous, { btc: true, fx: false })
    expect(limited.btcError).toContain('429')
    expect(limited.history.btcUsd).toEqual(previous.btcUsd)
    // Válida, mas sem o passado que já estava guardado: não apaga em silêncio.
    serve(() => json({ prices: [{ time: sec, USD: 100_000 }] }))
    const shrunk = await fetchHistory(undefined, previous, { btc: true, fx: false })
    expect(shrunk.btcError).toContain('inválida')
    expect(shrunk.history.btcUsd).toEqual(previous.btcUsd)
  })

  it('cadência: cofre antigo já, semana, entrada nova com respiro, nunca a cada abertura', () => {
    const now = Date.parse('2026-12-10T12:00:00.000Z')
    const history = (btcFetchedAt?: string): PriceHistory => ({
      fetchedAt: '2026-12-10T12:00:00.000Z', btcFetchedAt, btcBrl: [],
      btcUsd: [['2012-01-02', 10], ['2026-12-09', 100_000]], usdcBrl: [],
    })
    const wallet = (time: number, marketUsd?: number): Asset => ({
      id: 'a', kind: 'btc-onchain', label: 'teste', source: 'x', quantity: 0, avgPriceBrl: 0,
      txHistory: { source: 'x', counts: [], events: [{
        txid: '1'.padStart(64, '0'), kind: 'receive', netSats: 1000, inSats: 1000, outSats: 0,
        feeSats: 0, confirmed: true, time, refs: ['0/0'],
        ...(marketUsd && { marketUsd, marketTime: time }),
      }] },
    })
    const recent = Math.floor(Date.parse('2026-12-10T10:00:00.000Z') / 1000)
    expect(btcHistoryDue(undefined, [], now)).toBe(true)
    expect(btcHistoryDue(history(), [], now)).toBe(true)
    expect(btcHistoryDue(history('2026-12-03T12:00:00.000Z'), [], now)).toBe(true)
    expect(btcHistoryDue(history('2026-12-10T11:00:00.000Z'), [wallet(recent)], now)).toBe(false)
    expect(btcHistoryDue(history('2026-12-08T12:00:00.000Z'), [wallet(recent)], now)).toBe(true)
    expect(btcHistoryDue(history('2026-12-08T12:00:00.000Z'), [wallet(recent, 100_000)], now)).toBe(false)
    // Anterior à série não faz baixar tudo de novo para continuar sem preço.
    expect(btcHistoryDue(history('2026-12-08T12:00:00.000Z'), [wallet(Math.floor(Date.UTC(2010, 0, 1) / 1000))], now)).toBe(false)
  })

  it('preço de agora só entra na diária se for de hoje', () => {
    const history: PriceHistory = {
      fetchedAt: '2026-12-09T12:00:00.000Z', btcFetchedAt: '2026-12-09T12:00:00.000Z',
      btcBrl: [], btcUsd: [['2026-12-09', 100_000]], usdcBrl: [],
    }
    const prices = { btc: { brl: 500_000, usd: 101_000 }, usdc: { brl: 5, usd: 1 }, updatedAt: '2026-12-10T15:00:00' }
    expect(withCurrentBtcPrice(history, prices, '2026-12-10').btcUsd.at(-1)).toEqual(['2026-12-10', 101_000])
    expect(withCurrentBtcPrice(history, prices, '2026-12-11')).toBe(history)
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
