import { describe, expect, it } from 'vitest'
import { btcPriceWindow, btcSatsSeries, buildTxLabelIndex, detectOwnTransfers, priceChange, resolveOwnTxids, resolveTxClass, satsChange, txClassChangesChart } from './timeline'
import type { Asset, BtcHistoryCount, BtcTxEvent } from './types'

// Valores e datas inventados.
const now = new Date(2026, 11, 9, 18, 0, 0)
const noon = (y: number, m: number, d: number) => Math.floor(new Date(y, m - 1, d, 12).getTime() / 1000)
const ev = (
  txid: string,
  time: number,
  netSats: number,
  kind: BtcTxEvent['kind'] = 'receive',
  confirmed = true,
): BtcTxEvent => ({
  txid: txid.repeat(64).slice(0, 64), kind, netSats, inSats: Math.max(netSats, 0), outSats: Math.max(-netSats, 0),
  feeSats: 0, confirmed, time: confirmed ? time : undefined, refs: ['0/0'],
})
const asset = (events: BtcTxEvent[], kind: Asset['kind'] = 'btc-onchain'): Asset => ({
  id: Math.random().toString(), kind, label: 'BTC', quantity: 0, avgPriceBrl: 0,
  txHistory: { source: 'x', counts: [], events },
})
const series: [string, number][] = [
  ['2026-11-09', 90_000],
  ['2026-12-01', 100_000],
  ['2026-12-03', 110_000],
  ['2026-12-09', 105_000],
]

describe('preço do BTC com movimentos marcados', () => {
  it('janela por período, buraco no seu lugar e vazio de antes cortado', () => {
    const week = btcPriceWindow(series, [], 7, undefined, now)
    // Série só tem preço no dia 3 e no 9 dentro da semana: começa no 3,
    // os dias sem preço continuam pontos nulos, nunca ponte.
    expect(week[0].date).toBe('2026-12-03')
    expect(week.at(-1)?.date).toBe('2026-12-09')
    expect(week.find((p) => p.date === '2026-12-05')?.price).toBeNull()
    expect(btcPriceWindow(series, [], 30, undefined, now)[0].date).toBe('2026-11-09')
    expect(btcPriceWindow(series, [], 365, undefined, now)[0].date).toBe('2026-11-09')
  })

  it('mesmo dia soma por tipo entre ativos; self, sem confirmação e manual fora', () => {
    const points = btcPriceWindow(series, [
      asset([
        ev('a', noon(2026, 12, 3), 10_000),
        ev('b', noon(2026, 12, 3), -2_000, 'send'),
        ev('c', noon(2026, 12, 3), -150, 'self'),
        ev('d', noon(2026, 12, 3), 999, 'receive', false),
      ]),
      asset([ev('e', noon(2026, 12, 3), 5_000, 'mixed'), ev('f', noon(2026, 12, 1), -1_000, 'mixed')]),
      asset([ev('g', noon(2026, 12, 3), 7777)], 'lbtc'),
    ], 30, undefined, now)
    // Entrada e saída no mesmo dia não viram líquido.
    expect(points.find((p) => p.date === '2026-12-03')).toMatchObject({ inSats: 15_000, outSats: 2_000 })
    expect(points.find((p) => p.date === '2026-12-01')).toMatchObject({ inSats: 0, outSats: 1_000 })
  })

  it('movimento em dia sem preço fica no ponto, sem preço inventado', () => {
    const points = btcPriceWindow(series, [asset([ev('a', noon(2026, 12, 5), 4_000)])], 30, undefined, now)
    expect(points.find((p) => p.date === '2026-12-05')).toEqual({
      date: '2026-12-05', price: null, inSats: 4_000, outSats: 0, manualInSats: 0,
    })
  })

  it('compra manual com data marca o dia com o mesmo ponto; sem data não marca', () => {
    const lbtc: Asset = {
      id: 'l', kind: 'lbtc', label: 'L-BTC', quantity: 0.02, avgPriceBrl: 0,
      purchases: [
        { date: '2026-12-03', sats: 12_000, usdPerBtc: 100_000, real: false },
        { date: '2026-12-03', sats: 3_000, depix: 300, usdPerBtc: 90_000, real: true },
        { sats: 50_000, usdPerBtc: 90_000, real: false },
      ],
    }
    const points = btcPriceWindow(series, [lbtc], 30, undefined, now)
    expect(points.find((p) => p.date === '2026-12-03')).toMatchObject({ manualInSats: 15_000, manualLabel: 'L-BTC' })
    // A compra sem data não inventa dia: nenhum outro ponto ganha marca manual.
    expect(points.filter((p) => p.manualInSats > 0).map((p) => p.date)).toEqual(['2026-12-03'])
    // Só compras manuais, sem on-chain: o dia continua no gráfico.
    expect(points.find((p) => p.date === '2026-12-03')).toMatchObject({ inSats: 0, outSats: 0 })
  })

  it('preço atual entra no dia em que foi buscado, por cima do diário', () => {
    const today = btcPriceWindow(series, [], 30, { usd: 108_000, at: new Date(2026, 11, 9, 9).toISOString() }, now)
    expect(today.at(-1)?.price).toBe(108_000)
    // Buscado ontem e série sem hoje: ontem ganha o preço, hoje continua buraco.
    const stale = btcPriceWindow(series.slice(0, 3), [], 30, { usd: 108_000, at: new Date(2026, 11, 8, 9).toISOString() }, now)
    expect(stale.find((p) => p.date === '2026-12-08')?.price).toBe(108_000)
    expect(stale.at(-1)?.price).toBeNull()
  })

  it('própria detectada entre carteiras não marca o preço; corrigida para compra, marca', () => {
    const pair = [
      asset([ev('x', noon(2026, 12, 3), -10_012, 'send')]),
      asset([ev('x', noon(2026, 12, 3), 10_000)]),
    ]
    expect(btcPriceWindow(series, pair, 30, undefined, now).find((p) => p.date === '2026-12-03')).toMatchObject({ inSats: 0, outSats: 0 })
    const labelled = [
      asset([ev('x', noon(2026, 12, 3), -10_012, 'send')]),
      { ...asset([ev('x', noon(2026, 12, 3), 10_000)]), txLabels: [{ txid: 'x'.repeat(64), label: 'buy' as const }] },
    ]
    expect(btcPriceWindow(series, labelled, 30, undefined, now).find((p) => p.date === '2026-12-03')).toMatchObject({ inSats: 10_000, outSats: 10_012 })
  })

  it('entrada única corrigida para própria perde o marcador no preço', () => {
    const plain = btcPriceWindow(series, [asset([ev('a', noon(2026, 12, 3), 10_000)])], 30, undefined, now)
    expect(plain.find((p) => p.date === '2026-12-03')).toMatchObject({ inSats: 10_000 })
    const labelled = [
      { ...asset([ev('a', noon(2026, 12, 3), 10_000)]), txLabels: [{ txid: 'a'.repeat(64), label: 'own' as const }] },
    ]
    expect(btcPriceWindow(series, labelled, 30, undefined, now).find((p) => p.date === '2026-12-03')).toMatchObject({ inSats: 0, outSats: 0 })
  })

  it('sem série ou com um preço só, vazio; variação é da janela', () => {
    expect(btcPriceWindow(undefined, [], 30, undefined, now)).toEqual([])
    expect(btcPriceWindow([['2026-12-09', 100_000]], [], 30, undefined, now)).toEqual([])
    expect(btcPriceWindow(series, [], 7, undefined, new Date(2027, 5, 1))).toEqual([])
    const points = btcPriceWindow(series, [], 30, undefined, now)
    expect(priceChange(points)?.last).toBe(105_000)
    expect(priceChange(points)?.pct).toBeCloseTo(105_000 / 90_000 - 1)
    expect(priceChange([])).toBeUndefined()
  })
})

describe('série de sats por evento', () => {
  // Carteira com cobertura completa: contagem e saldo batem com os eventos.
  const wallet = (id: string, qtyBtc: number, events: BtcTxEvent[], extra: Partial<Asset> = {}): Asset => {
    const counts: BtcHistoryCount[] = [
      {
        ref: '0/0',
        chain: events.filter((e) => e.confirmed).length,
        mempool: 0,
        chainSats: events.filter((e) => e.confirmed).reduce((s, e) => s + e.netSats, 0),
        complete: true,
      },
    ]
    return {
      id, kind: 'btc-onchain', label: 'BTC', quantity: qtyBtc, avgPriceBrl: 0,
      txHistory: { source: 'x', counts, events },
      ...extra,
    }
  }
  const lbtc = (qtyBtc: number, purchases: Asset['purchases']): Asset => ({
    id: 'l', kind: 'lbtc', label: 'L-BTC', quantity: qtyBtc, avgPriceBrl: 0, purchases,
  })
  const total = (s: ReturnType<typeof btcSatsSeries>, date: string) => s.points.find((p) => p.date === date)?.total

  it('degrau no dia da compra; abertura é nível inicial sem degrau', () => {
    const s = btcSatsSeries([
      wallet('w', 0.00009, [
        ev('a', noon(2026, 12, 3), 10_000),
        ev('m', noon(2026, 12, 3), -1_000, 'mixed'),
      ]),
      lbtc(0.00012, [{ date: '2026-12-05', sats: 12_000 }]),
    ], 'all', now)
    expect(s.totalNow).toBe(21_000)
    expect(s.partial).toBe(false)
    expect(s.unlinkedLiquid).toBe(false)
    // Janela "tudo" começa um dia antes do primeiro evento, na abertura.
    expect(s.points[0]).toMatchObject({ date: '2026-12-02', total: 0 })
    expect(total(s, '2026-12-03')).toBe(9_000)
    expect(s.points.find((p) => p.date === '2026-12-03')).toMatchObject({
      legs: { inSats: 10_000, outSats: 1_000 },
    })
    expect(total(s, '2026-12-05')).toBe(21_000)
    expect(s.points.find((p) => p.date === '2026-12-05')?.legs.lbtcInSats).toBe(12_000)
    expect(total(s, '2026-12-09')).toBe(21_000)
    expect(satsChange(s.points)).toEqual({ last: 21_000, delta: 21_000 })
  })

  it('transferência ligada quase plana: só a taxa desce', () => {
    const txid = 't'.repeat(64)
    const s = btcSatsSeries([
      wallet('w', 0.0001, [ev('t', noon(2026, 12, 5), 10_000)], {
        liquidLinks: [{ txid, lbtcId: 'l', sats: 10_012, feeSats: 12, date: '2026-12-05' }],
      }),
      lbtc(0, [{ date: '2026-12-03', sats: 10_012 }]),
    ], 'all', now)
    expect(s.totalNow).toBe(10_000)
    expect(s.unlinkedLiquid).toBe(false)
    expect(total(s, '2026-12-03')).toBe(10_012)
    expect(total(s, '2026-12-05')).toBe(10_000)
    expect(s.points.find((p) => p.date === '2026-12-05')?.legs).toMatchObject({
      linkedInSats: 10_000,
      lbtcOutSats: 10_012,
    })
  })

  it('transferência própria entre carteiras não desenha degrau de compra', () => {
    const txid = 'x'.repeat(64)
    const assets = [
      wallet('a', 0, [ev('x', noon(2026, 12, 4), -10_012, 'send')]),
      wallet('b', 0.0001, [ev('x', noon(2026, 12, 4), 10_000)]),
    ]
    expect(detectOwnTransfers(assets)).toEqual(new Set([txid]))
    const s = btcSatsSeries(assets, 'all', now)
    expect(s.totalNow).toBe(10_000)
    // Abertura é o saldo antes de mudar de bolso; depois, só a taxa desce.
    expect(total(s, '2026-12-03')).toBe(10_012)
    expect(total(s, '2026-12-04')).toBe(10_000)
    expect(s.points.find((p) => p.date === '2026-12-04')?.legs).toMatchObject({
      inSats: 0,
      outSats: 0,
      ownNetSats: -12,
      own: true,
    })
  })

  it('compra sem data fora da série; Lightning fora do total', () => {
    const s = btcSatsSeries([
      lbtc(0.0005, [{ date: '2026-12-03', sats: 12_000 }, { sats: 30_000 }]),
      { id: 'ln', kind: 'lightning', label: 'Lightning', quantity: 0.001, avgPriceBrl: 0 },
    ], 'all', now)
    expect(s.totalNow).toBe(50_000)
    expect(total(s, '2026-12-02')).toBe(38_000)
    expect(total(s, '2026-12-03')).toBe(50_000)
    // Só a compra com data aparece nas pernas.
    expect(s.points.filter((p) => p.legs.lbtcInSats > 0).map((p) => p.date)).toEqual(['2026-12-03'])
    expect(satsChange(s.points)?.delta).toBe(12_000)
  })

  it('cobertura parcial: linha só começa no primeiro ponto coberto', () => {
    const w = wallet('w', 0.0001, [ev('a', noon(2026, 12, 3), 10_000)])
    // Backfill parado: o servidor diz 2, o cofre só tem 1.
    w.txHistory = {
      source: 'x',
      counts: [{ ref: '0/0', chain: 2, mempool: 0, chainSats: 10_000, complete: false }],
      events: w.txHistory?.events ?? [],
    }
    const s = btcSatsSeries([w], 'all', now)
    expect(s.partial).toBe(true)
    expect(total(s, '2026-12-02')).toBeNull()
    expect(total(s, '2026-12-03')).toBe(10_000)
  })

  it('Liquid não ligada: aviso, e total pode contar 2×', () => {
    const s = btcSatsSeries([
      wallet('w', 0.0001, [ev('a', noon(2026, 12, 5), 10_000)]),
      lbtc(0.0001, [{ date: '2026-12-03', sats: 10_000 }]),
    ], 'all', now)
    expect(s.unlinkedLiquid).toBe(true)
    expect(s.totalNow).toBe(20_000)
    expect(total(s, '2026-12-03')).toBe(10_000)
    expect(total(s, '2026-12-05')).toBe(20_000)
  })

  it('abertura negativa não desce abaixo de zero: dias negativos são buraco', () => {
    // Compra datada e entrada on-chain dos mesmos sats, sem ligar, com o
    // L-BTC já zerado à mão: os deltas somam 20 mil para um total de 10 mil.
    const s = btcSatsSeries([
      wallet('w', 0.0001, [ev('a', noon(2026, 12, 5), 10_000)]),
      lbtc(0, [{ date: '2026-12-03', sats: 10_000 }]),
    ], 'all', now)
    expect(total(s, '2026-12-02')).toBeNull()
    expect(total(s, '2026-12-03')).toBe(0)
    expect(total(s, '2026-12-05')).toBe(10_000)
  })

  it('janela por período entra no nível da janela; sem deltas, série vazia', () => {
    const s = btcSatsSeries([
      wallet('w', 0.0001, [ev('a', noon(2026, 12, 3), 10_000)]),
    ], 7, now)
    expect(s.points[0]).toMatchObject({ date: '2026-12-02', total: 0 })
    expect(s.points).toHaveLength(8)
    expect(satsChange(s.points)).toEqual({ last: 10_000, delta: 10_000 })
    const empty = btcSatsSeries([lbtc(0.0005, undefined)], 'all', now)
    expect(empty.points).toEqual([])
    expect(empty.totalNow).toBe(50_000)
    expect(satsChange([])).toBeUndefined()
  })
})

describe('reclassificação manual de evento', () => {
  const txid = (c: string) => c.repeat(64).slice(0, 64)
  const wallet = (id: string, qtyBtc: number, events: BtcTxEvent[], extra: Partial<Asset> = {}): Asset => {
    const counts: BtcHistoryCount[] = [
      {
        ref: '0/0',
        chain: events.filter((e) => e.confirmed).length,
        mempool: 0,
        chainSats: events.filter((e) => e.confirmed).reduce((s, e) => s + e.netSats, 0),
        complete: true,
      },
    ]
    return {
      id, kind: 'btc-onchain', label: 'BTC', quantity: qtyBtc, avgPriceBrl: 0,
      txHistory: { source: 'x', counts, events },
      ...extra,
    }
  }
  const total = (s: ReturnType<typeof btcSatsSeries>, date: string) => s.points.find((p) => p.date === date)?.total

  it('o manual vence a detecção, nas duas pernas; sem ele, as duas leem própria', () => {
    const x = txid('x')
    const assets = [
      wallet('a', 0, [ev('x', noon(2026, 12, 4), -10_012, 'send')]),
      wallet('b', 0.0001, [ev('x', noon(2026, 12, 4), 10_000)], { txLabels: [{ txid: x, label: 'buy' }] }),
    ]
    expect(detectOwnTransfers(assets)).toEqual(new Set([x]))
    expect(resolveOwnTxids(assets)).toEqual(new Set())
    const index = buildTxLabelIndex(assets)
    expect(resolveTxClass(index, resolveOwnTxids(assets), 'b', assets[1].txHistory?.events[0] as BtcTxEvent)).toBe('buy')
    expect(resolveTxClass(index, resolveOwnTxids(assets), 'a', assets[0].txHistory?.events[0] as BtcTxEvent)).toBe('send')
    // Voltar ao automático devolve a detecção: sem a correção, é própria.
    const without = assets.map((a) => (a.id === 'b' ? { ...a, txLabels: [] } : a))
    expect(resolveTxClass(buildTxLabelIndex(without), resolveOwnTxids(without), 'b', assets[1].txHistory?.events[0] as BtcTxEvent)).toBe('own')
    const plain = [
      wallet('a', 0, [ev('x', noon(2026, 12, 4), -10_012, 'send')]),
      wallet('b', 0.0001, [ev('x', noon(2026, 12, 4), 10_000)]),
    ]
    const index2 = buildTxLabelIndex(plain)
    expect(resolveTxClass(index2, resolveOwnTxids(plain), 'b', plain[1].txHistory?.events[0] as BtcTxEvent)).toBe('own')
    expect(resolveTxClass(index2, resolveOwnTxids(plain), 'a', plain[0].txHistory?.events[0] as BtcTxEvent)).toBe('own')
  })

  it('só a troca de lado redesenha o gráfico', () => {
    expect(txClassChangesChart('receive', 'buy')).toBe(false)
    expect(txClassChangesChart('buy', 'received')).toBe(false)
    expect(txClassChangesChart('receive', 'own')).toBe(true)
    expect(txClassChangesChart('own', 'buy')).toBe(true)
    expect(txClassChangesChart('own', 'own')).toBe(false)
  })

  it('entrada única corrigida para própria não desenha degrau', () => {
    const x = txid('x')
    const s = btcSatsSeries([
      wallet('w', 0.0001, [ev('x', noon(2026, 12, 4), 10_000)], { txLabels: [{ txid: x, label: 'own' }] }),
    ], 'all', now)
    expect(s.totalNow).toBe(10_000)
    // Os sats já eram teus: vivem na abertura, sem degrau no dia.
    expect(total(s, '2026-12-03')).toBe(10_000)
    expect(total(s, '2026-12-04')).toBe(10_000)
    expect(s.points.find((p) => p.date === '2026-12-04')?.legs).toMatchObject({ inSats: 0, own: true, ownNetSats: 0 })
    // Sem a correção, o mesmo evento sobe no dia.
    const plain = btcSatsSeries([wallet('w', 0.0001, [ev('x', noon(2026, 12, 4), 10_000)])], 'all', now)
    expect(total(plain, '2026-12-03')).toBe(0)
    expect(total(plain, '2026-12-04')).toBe(10_000)
  })

  it('própria detectada reclassificada para compra volta a desdobrar as pernas', () => {
    const x = txid('x')
    const assets = [
      wallet('a', 0, [ev('x', noon(2026, 12, 4), -10_012, 'send')]),
      wallet('b', 0.0001, [ev('x', noon(2026, 12, 4), 10_000)], { txLabels: [{ txid: x, label: 'buy' }] }),
    ]
    const s = btcSatsSeries(assets, 'all', now)
    expect(s.totalNow).toBe(10_000)
    // O nível não muda — as pernas somam a mesma taxa — só o desdobramento muda.
    expect(total(s, '2026-12-03')).toBe(10_012)
    expect(total(s, '2026-12-04')).toBe(10_000)
    expect(s.points.find((p) => p.date === '2026-12-04')?.legs).toMatchObject({
      inSats: 10_000, outSats: 10_012, ownNetSats: 0, own: false,
    })
  })

  it('própria manual não é Liquid por marcar; compra continua candidata', () => {
    const lbtcAsset: Asset = {
      id: 'l', kind: 'lbtc', label: 'L-BTC', quantity: 0.0001, avgPriceBrl: 0,
      purchases: [{ date: '2026-12-03', sats: 10_000 }],
    }
    const own = btcSatsSeries([
      wallet('w', 0.0001, [ev('a', noon(2026, 12, 5), 10_000)], { txLabels: [{ txid: txid('a'), label: 'own' }] }),
      lbtcAsset,
    ], 'all', now)
    expect(own.unlinkedLiquid).toBe(false)
    const bought = btcSatsSeries([
      wallet('w', 0.0001, [ev('a', noon(2026, 12, 5), 10_000)], { txLabels: [{ txid: txid('a'), label: 'buy' }] }),
      lbtcAsset,
    ], 'all', now)
    expect(bought.unlinkedLiquid).toBe(true)
  })
})
