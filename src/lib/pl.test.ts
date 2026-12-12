import { describe, expect, it } from 'vitest'
import { btcCostBasis, btcPriceOn, marketPriceAt, matchMarketPrices, priceOn } from './pl'
import { btcAverage, valueAsset } from './portfolio'
import type { Asset, BtcTxEvent, Prices } from './types'
import { normalize } from './vault'

const txid = (n: number) => n.toString(16).padStart(64, '0')
const noon = (day: string) => Math.floor(new Date(`${day}T12:00:00`).getTime() / 1000)

const ev = (n: number, kind: BtcTxEvent['kind'], netSats: number, day = '2026-01-10', extra: Partial<BtcTxEvent> = {}): BtcTxEvent => ({
  txid: txid(n),
  kind,
  netSats,
  inSats: Math.max(netSats, 0),
  outSats: Math.max(-netSats, 0),
  feeSats: 0,
  confirmed: true,
  time: noon(day),
  refs: ['0/0'],
  ...extra,
})

const asset = (events: BtcTxEvent[], extra: Partial<Asset> = {}): Asset => ({
  id: 'a',
  kind: 'btc-onchain',
  label: 'teste',
  source: 'x',
  quantity: 0,
  txHistory: { source: 'x', counts: [], events },
  ...extra,
})

const series: [string, number][] = [
  ['2026-01-10', 300_000],
  ['2026-02-10', 400_000],
]

describe('pl: preço do dia', () => {
  it('casa local, aceita até 3 dias antes e não estica o passado', () => {
    expect(priceOn(series, '2026-01-10')).toBe(300_000)
    expect(priceOn(series, '2026-01-13')).toBe(300_000)
    expect(priceOn(series, '2026-01-14')).toBeUndefined()
    expect(priceOn(series, '2025-01-10')).toBeUndefined()
  })
})

describe('pl: custo médio', () => {
  it('duas entradas, saída na proporção e taxa própria mantendo custo', () => {
    const a = asset([
      ev(1, 'receive', 50_000_000, '2026-01-10'),
      ev(2, 'receive', 50_000_000, '2026-02-10'),
      ev(3, 'send', -50_000_000, '2026-03-01'),
      ev(4, 'self', -100_000, '2026-03-02', { feeSats: 100_000 }),
    ])
    const b = btcCostBasis(a, series)
    // Custo 350 mil por 1 BTC; sair metade leva metade; a taxa não leva custo.
    expect(b?.costUsd).toBe(175_000)
    expect(b?.pricedSats).toBe(49_900_000)
    expect(b?.estimated).toBe(true)
  })

  it('correção vence a estimativa e entrada antiga sem preço fica fora', () => {
    const old = ev(1, 'receive', 10_000_000, '2024-01-10')
    const recent = ev(2, 'receive', 10_000_000, '2026-01-10')
    const b = btcCostBasis(asset([old, recent]), series)
    expect(b?.unpricedSats).toBe(10_000_000)
    expect(b?.costUsd).toBe(30_000)
    const fixed = btcCostBasis(
      asset([old, recent], { txPrices: [{ txid: txid(1), usd: 200_000 }, { txid: txid(2), usd: 280_000 }] }),
      series,
    )
    expect(fixed?.unpricedSats).toBe(0)
    expect(fixed?.costUsd).toBe(48_000)
    expect(fixed?.estimated).toBe(false)
    expect(fixed?.receives.every((r) => r.corrected)).toBe(true)
  })

  it('mistura positiva é entrada, negativa é saída; sem confirmação fora', () => {
    const b = btcCostBasis(
      asset([
        ev(1, 'mixed', 20_000_000, '2026-01-10'),
        ev(2, 'mixed', -10_000_000, '2026-02-01'),
        ev(3, 'receive', 90_000_000, '2026-02-10', { confirmed: false, time: undefined }),
      ]),
      series,
    )
    expect(b?.pricedSats).toBe(10_000_000)
    expect(b?.costUsd).toBe(30_000)
    expect(b?.receives).toHaveLength(1)
  })

  it('saída maior que o conhecido marca incompleto, sem negativo', () => {
    const b = btcCostBasis(asset([ev(1, 'receive', 1000), ev(2, 'send', -5000, '2026-02-01')]), series)
    expect(b?.incomplete).toBe(true)
    expect(b?.pricedSats).toBe(0)
    expect(b?.costUsd).toBe(0)
  })

  it('sem histórico não há custo inventado', () => {
    expect(btcCostBasis(asset([]), series)).toBeUndefined()
  })

  it('entrada do Liquid carrega o custo das compras, sem estimativa', () => {
    // Entrada de 0,1 BTC: mercado do dia seria US$ 300 mil; o custo
    // carregado do Liquid é US$ 90 mil — é ele que entra na conta.
    const a = asset([ev(1, 'receive', 10_000_000, '2026-01-10')], {
      liquidLinks: [{ txid: txid(1), lbtcId: 'l', sats: 10_100_000, feeSats: 100_000, usdPerBtc: 90_000, date: '2026-01-10' }],
    })
    const b = btcCostBasis(a, series)
    expect(b?.costUsd).toBe(9_000)
    expect(b?.estimated).toBe(false)
    expect(b?.receives[0].linked).toBe(true)
    expect(b?.receives[0].priceUsd).toBe(90_000)
  })

  it('correção manual vence até o custo ligado', () => {
    const a = asset([ev(1, 'receive', 10_000_000, '2026-01-10')], {
      liquidLinks: [{ txid: txid(1), lbtcId: 'l', sats: 10_100_000, feeSats: 100_000, usdPerBtc: 90_000, date: '2026-01-10' }],
      txPrices: [{ txid: txid(1), usd: 100_000 }],
    })
    const b = btcCostBasis(a, series)
    expect(b?.costUsd).toBe(10_000)
    expect(b?.receives[0].corrected).toBe(true)
    expect(b?.receives[0].linked).toBe(false)
  })

  it('transferência própria carrega o custo da origem, não o mercado do dia', () => {
    // Origem: 1 BTC a 300 mil; sai metade em 01/03. Destino: recebe a
    // metade no mesmo txid, num dia em que o mercado está a 400 mil.
    const own = new Set([txid(3)])
    const origem = asset([
      ev(1, 'receive', 100_000_000, '2026-01-10'),
      ev(3, 'send', -50_000_000, '2026-03-01'),
    ])
    const destino = asset([ev(3, 'receive', 50_000_000, '2026-03-01', { marketUsd: 400_000 })])
    // A origem registra o médio da pilha na hora do envio.
    const baseOrigem = btcCostBasis(origem, series, [], { ownTxids: own })
    expect(baseOrigem?.ownSendCost.get(txid(3))).toBe(300_000)
    // Sem o custo carregado, o destino toma o mercado do dia.
    expect(btcCostBasis(destino, series, [], { ownTxids: own })?.costUsd).toBe(200_000)
    // Com ele, a metade chega a 300 mil — e não é estimativa.
    const carregado = btcCostBasis(destino, series, [], { ownTxids: own, originCost: baseOrigem?.ownSendCost })
    expect(carregado?.costUsd).toBe(150_000)
    expect(carregado?.estimated).toBe(false)
    expect(carregado?.receives[0].carried).toBe(true)
    expect(carregado?.receives[0].priceUsd).toBe(300_000)
    // Correção manual continua vencendo o custo carregado.
    const corrigido = btcCostBasis(
      asset([ev(3, 'receive', 50_000_000, '2026-03-01', { marketUsd: 400_000 })], {
        txPrices: [{ txid: txid(3), usd: 350_000 }],
      }),
      series,
      [],
      { ownTxids: own, originCost: baseOrigem?.ownSendCost },
    )
    expect(corrigido?.costUsd).toBe(175_000)
    expect(corrigido?.receives[0].carried).toBe(false)
    expect(corrigido?.receives[0].corrected).toBe(true)
  })
})

describe('pl: na carteira', () => {
  const prices: Prices = { btc: { brl: 2_500_000, usd: 500_000 }, usdc: { brl: 5, usd: 1 }, updatedAt: '2026-12-09T12:00:00.000Z' }
  const history = { fetchedAt: prices.updatedAt, btcUsd: series, usdcBrl: [] as [string, number][] }
  const a = asset([ev(1, 'receive', 10_000_000, '2024-01-10'), ev(2, 'receive', 10_000_000, '2026-01-10')], { quantity: 0.2 })

  it('linha do médio: só os sats com preço pesam; sem preço fica fora e é dito', () => {
    // 0,1 BTC a 300 mil precificado + 0,1 BTC sem preço: linha a 300 mil, 0,1 BTC sem custo.
    const avg = btcAverage([a], history)
    expect(avg?.priceUsd).toBe(300_000)
    expect(avg?.knownSats).toBe(10_000_000)
    expect(avg?.unknownSats).toBe(10_000_000)
    // O valor do ativo continua sendo quantidade vezes preço de hoje, sem custo.
    const v = valueAsset(a, prices)
    expect(v.valueUsd).toBe(100_000)
    expect('costUsd' in v).toBe(false)
  })

  it('médio informado no Lightning não entra na linha; on-chain usa o histórico', () => {
    // Lightning é para gastar: nem o médio guardado pesa na linha — não há
    // linha só de Lightning, e com on-chain junto ele não conta nem como
    // "sem custo".
    const ln = btcAverage([{ ...a, kind: 'lightning', quantity: 0.1, avgPriceUsd: 250_000 }], history)
    expect(ln).toBeUndefined()
    expect(btcAverage([{ ...a, kind: 'lightning', quantity: 0.1, avgPriceUsd: 250_000 }, a], history)?.priceUsd).toBe(300_000)
    // On-chain com médio informado continua usando as entradas, não o médio.
    expect(btcAverage([{ ...a, avgPriceUsd: 250_000 }], history)?.priceUsd).toBe(300_000)
  })

  it('correção torta cai uma a uma, a boa e o cofre ficam', () => {
    const data = normalize({
      version: 1,
      assets: [{ ...a, txPrices: [{ txid: txid(2), brl: 280_000 }, { txid: 'zz', brl: 1 }, { txid: txid(3), brl: -5 }, { txid: txid(2), brl: 9 }] }],
      snapshots: [],
      settings: { hideBalances: false },
    })
    expect(data.assets[0].txPrices).toEqual([{ txid: txid(2), brl: 280_000 }])
  })

  it('legado em real: correção com câmbio converte na hora e sem câmbio não inventa', () => {
    const fx: [string, number][] = [['2026-01-10', 5]]
    const old = asset([ev(2, 'receive', 10_000_000, '2026-01-10')], {
      txPrices: [{ txid: txid(2), brl: 1_400_000 }],
    })
    // Sem migrateTxPrices, a conversão é on-the-fly no btcCostBasis:
    // 1.400.000 ÷ 5 = 280 mil por BTC, 0,1 BTC = 28 mil.
    expect(btcCostBasis(old, series, fx)?.costUsd).toBe(28_000)
    expect(btcCostBasis(old, series, [])?.unpricedSats).toBe(10_000_000)
    // Abrir não grava o dólar ao lado: a correção continua só em real.
    const data = normalize({ version: 1, assets: [old], snapshots: [], settings: { hideBalances: false } })
    expect(data.assets[0].txPrices).toEqual([{ txid: txid(2), brl: 1_400_000 }])
  })
})

describe('pl: dia da compra preenche o preço', () => {
  it('preço do dia na série local, dizendo a data do ponto usado', () => {
    expect(btcPriceOn(series, '2026-01-10', '2026-12-09')).toEqual({ usd: 300_000, date: '2026-01-10' })
    // Anos velhos são semanais: ponto mais próximo até 3 dias, sem esconder qual.
    expect(btcPriceOn(series, '2026-01-13', '2026-12-09')).toEqual({ usd: 300_000, date: '2026-01-10' })
    expect(btcPriceOn(series, '2026-02-07', '2026-12-09')).toEqual({ usd: 400_000, date: '2026-02-10' })
  })

  it('fora da série, buraco maior, futuro e data torta não inventam preço', () => {
    expect(btcPriceOn(series, '2025-01-10', '2026-12-09')).toEqual({ error: 'sem-preco' })
    // Nem dois dias antes do primeiro ponto: o passado não se estica.
    expect(btcPriceOn(series, '2026-01-08', '2026-12-09')).toEqual({ error: 'sem-preco' })
    expect(btcPriceOn(series, '2026-01-14', '2026-12-09')).toEqual({ error: 'sem-preco' })
    expect(btcPriceOn([], '2026-01-10', '2026-12-09')).toEqual({ error: 'sem-preco' })
    expect(btcPriceOn(series, '2026-12-10', '2026-12-09')).toEqual({ error: 'futura' })
    expect(btcPriceOn(series, '2026-02-30', '2026-12-09')).toEqual({ error: 'invalida' })
    expect(btcPriceOn(series, '', '2026-12-09')).toEqual({ error: 'invalida' })
  })
})

describe('pl: mercado na entrada', () => {
  const hour = 3600
  const day = 24 * hour
  const t0 = Math.floor(Date.UTC(2012, 0, 2, 12) / 1000)
  // Semanal no velho, buraco grande no meio, de hora em hora no recente.
  const points = [
    { time: t0, usd: 10 },
    { time: t0 + 7 * day, usd: 20 },
    { time: t0 + 40 * day, usd: 30 },
    { time: t0 + 40 * day + hour, usd: 31 },
  ]

  it('ponto mais próximo da hora, empate no anterior, sem inventar em buraco', () => {
    expect(marketPriceAt(points, t0 + 3 * day)?.usd).toBe(10)
    expect(marketPriceAt(points, t0 + 4 * day)?.usd).toBe(20)
    expect(marketPriceAt(points, t0 + 40 * day + 40 * 60)?.usd).toBe(31)
    expect(marketPriceAt(points, t0 - 1)).toBeUndefined()
    expect(marketPriceAt(points, t0 + 20 * day)).toBeUndefined()
    expect(marketPriceAt(points, t0 + 41 * day)?.usd).toBe(31)
    expect(marketPriceAt(points, t0 + 43 * day)).toBeUndefined()
  })

  it('guarda só o ponto da entrada; correção vence e diária cobre a que chegou depois', () => {
    const old = ev(1, 'receive', 100_000_000, '2012-01-02', { time: t0 + 3 * day })
    const send = ev(2, 'send', -1000, '2012-01-03', { time: t0 + 3 * day })
    const [matched] = matchMarketPrices([asset([old, send])], points)
    expect(matched.txHistory?.events[0]).toMatchObject({ marketUsd: 10, marketTime: t0 })
    expect(matched.txHistory?.events[1].marketUsd).toBeUndefined()
    // O ponto casado vence a diária reduzida; a correção manual vence os dois.
    expect(btcCostBasis(matched, [['2012-01-05', 999]])?.receives[0].priceUsd).toBe(10)
    expect(btcCostBasis({ ...matched, txPrices: [{ txid: txid(1), usd: 12 }] }, [])?.receives[0].priceUsd).toBe(12)
    // Sem ponto casado ainda, a diária completa já dá o mercado do dia.
    expect(btcCostBasis(asset([old]), [['2012-01-02', 10], ['2012-01-09', 20]])?.costUsd).toBe(10)
    // Entrada anterior à série continua sem preço, nunca custo zero.
    const before = ev(3, 'receive', 100_000_000, '2010-01-01')
    expect(btcCostBasis(asset([before]), [['2012-01-02', 10]])?.unpricedSats).toBe(100_000_000)
  })

  it('cofre preserva ponto casado e carimbo; antigo abre sem eles', () => {
    const [matched] = matchMarketPrices([asset([ev(1, 'receive', 1000, '2012-01-02', { time: t0 })])], points)
    const history = {
      fetchedAt: '2026-12-10T12:00:00.000Z', btcFetchedAt: '2026-12-09T12:00:00.000Z',
      btcUsd: [['2012-01-02', 10]] as [string, number][], usdcBrl: [],
    }
    const data = normalize({ version: 1, assets: [matched], snapshots: [], history, settings: { hideBalances: false } })
    expect(data.assets[0].txHistory?.events[0]).toMatchObject({ marketUsd: 10, marketTime: t0 })
    expect(data.history?.btcFetchedAt).toBe(history.btcFetchedAt)
    const { btcFetchedAt: _dropped, ...legacy } = history
    expect(normalize({ version: 1, assets: [], snapshots: [], history: legacy, settings: { hideBalances: false } }).history?.btcUsd).toHaveLength(1)
  })
})
