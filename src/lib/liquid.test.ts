import { describe, expect, it } from 'vitest'
import type { Asset, BtcTxEvent, LbtcPurchase } from './types'
import {
  allLinkedTransfers,
  applyLbtcOutflow,
  applyLbtcSave,
  creditDepix,
  debitDepix,
  deleteLbtcPurchase,
  editLbtcPurchase,
  lbtcLots,
  lbtcOpeningAvg,
  lbtcOutflowCost,
  lbtcPurchase,
  linkLiquidTransfer,
  linkedPurchases,
  looksLikeLiquidTransfer,
  planLbtcEntry,
  purchaseUsdPerBtc,
  realCostUsdPerBtc,
  unlinkLiquidTransfer,
  type LinkedTransfer,
} from './liquid'

// Txid inventado, 64 hex; nenhum movimento de ninguém.
const txid = (n: number) => n.toString(16).padStart(64, '0')
const noon = (day: string) => Math.floor(new Date(`${day}T12:00:00`).getTime() / 1000)

const onchain = (extra: Partial<Asset> = {}): Asset => ({
  id: 'o',
  kind: 'btc-onchain',
  label: 'On-chain',
  quantity: 0.002,
  avgPriceBrl: 0,
  txHistory: {
    source: 'x',
    counts: [],
    events: [
      {
        txid: txid(1),
        kind: 'receive',
        netSats: 100_000,
        inSats: 100_000,
        outSats: 0,
        feeSats: 0,
        confirmed: true,
        time: noon('2026-12-10'),
        refs: ['0/0'],
      } satisfies BtcTxEvent,
    ],
  },
  ...extra,
})

const lbtc = (extra: Partial<Asset> = {}): Asset => ({
  id: 'l',
  kind: 'lbtc',
  label: 'L-BTC',
  quantity: 0.002,
  avgPriceBrl: 0,
  avgPriceUsd: 90_000,
  ...extra,
})

// Tudo inventado: nenhum valor, saldo ou compra de ninguém.
const asset = (extra: Partial<Asset>): Asset => ({
  id: 'x',
  kind: 'lbtc',
  label: 'Teste',
  quantity: 0.01,
  avgPriceBrl: 0,
  ...extra,
})

// Compra antiga, com preço congelado no cofre: o formulário novo não
// escreve preço, mas o cofre antigo ainda tem — e as contas de custo que
// restam leem ele, até a Remoção 3 apagá-las.
const priced = (date: string | undefined, sats: number, usdPerBtc: number, depix?: number): LbtcPurchase => ({
  ...(date ? { date } : {}),
  sats,
  ...(depix !== undefined ? { depix } : {}),
  usdPerBtc,
  real: depix !== undefined,
})

describe('realCostUsdPerBtc', () => {
  it('DePix pago pelo câmbio do dia, dividido pelos sats que entraram', () => {
    // 550 DePix a R$ 5,50 por dólar = US$ 100 por 0,001 BTC = US$ 100.000 por BTC.
    expect(realCostUsdPerBtc(550, 100_000, 5.5)).toBeCloseTo(100_000, 6)
    // Spread e taxa já dentro: pagou mais DePix pelo mesmo sats, custo maior.
    expect(realCostUsdPerBtc(561, 100_000, 5.5)).toBeCloseTo(102_000, 6)
  })

  it('recusa o que não dá custo: zero, negativo ou sem número', () => {
    expect(realCostUsdPerBtc(0, 100_000, 5.5)).toBeUndefined()
    expect(realCostUsdPerBtc(550, 0, 5.5)).toBeUndefined()
    expect(realCostUsdPerBtc(550, 100_000, 0)).toBeUndefined()
    expect(realCostUsdPerBtc(-10, 100_000, 5.5)).toBeUndefined()
    expect(realCostUsdPerBtc(Number.NaN, 100_000, 5.5)).toBeUndefined()
  })
})

describe('lbtcPurchase', () => {
  it('data ausente quando não é conhecida: sem data, nunca hoje inventado', () => {
    const semData = lbtcPurchase(undefined, 100_000)
    expect(semData.date).toBeUndefined()
    expect('date' in semData).toBe(false)
    expect(semData).toEqual({ sats: 100_000 })
    expect(lbtcPurchase('2026-12-10', 100_000).date).toBe('2026-12-10')
  })

  it('só data, sats e DePix: o registro não guarda preço', () => {
    expect(lbtcPurchase('2026-12-10', 100_000, 550)).toEqual({
      date: '2026-12-10',
      sats: 100_000,
      depix: 550,
    })
    const comDepix = lbtcPurchase('2026-12-10', 100_000, 550)
    expect('usdPerBtc' in comDepix).toBe(false)
    expect('real' in comDepix).toBe(false)
    const semDepix = lbtcPurchase('2026-12-10', 100_000, 0)
    expect(semDepix.depix).toBeUndefined()
    expect('depix' in semDepix).toBe(false)
  })
})

describe('planLbtcEntry', () => {
  // Criação: só a entrada e o DePix; preço não existe mais no plano.
  const criar = { entrySats: 100_000, depixPaid: 0 }

  it('criação como compra vira registro com data; sem data, fica sem data', () => {
    expect(planLbtcEntry({ ...criar, reason: 'compra', date: '2026-12-10' })).toEqual({
      purchase: { date: '2026-12-10', sats: 100_000 },
    })
    const semData = planLbtcEntry({ ...criar, reason: 'compra' })
    expect(semData).toEqual({ purchase: { sats: 100_000 } })
    expect('date' in (semData as { purchase: object }).purchase).toBe(false)
  })

  it('criação como compra com DePix: débito e registro, sem custo', () => {
    expect(planLbtcEntry({ ...criar, reason: 'compra', date: '2026-12-10', depixPaid: 550, depixBalance: 1000 })).toEqual({
      purchase: { date: '2026-12-10', sats: 100_000, depix: 550 },
      depixSpent: 550,
    })
  })

  it('criação como compra recusa DePix maior que o saldo e DePix inválido', () => {
    expect(planLbtcEntry({ ...criar, reason: 'compra', depixPaid: 1001, depixBalance: 1000 })).toEqual({
      error: 'DePix pago maior que o saldo DePix (1.000).',
    })
    expect(planLbtcEntry({ ...criar, reason: 'compra', depixPaid: Number.NaN })).toEqual({ error: 'DePix pago inválido' })
    expect(planLbtcEntry({ ...criar, reason: 'compra', depixPaid: -5 })).toEqual({ error: 'DePix pago inválido' })
  })

  it('transferência, abertura e só corrigir não criam registro nem tocam em preço', () => {
    expect(planLbtcEntry({ ...criar, reason: 'transferencia' })).toEqual({})
    expect(planLbtcEntry({ ...criar, reason: 'abertura' })).toEqual({})
    expect(planLbtcEntry({ ...criar, reason: 'manter' })).toEqual({})
    expect(planLbtcEntry({ ...criar, reason: 'compra', entrySats: 0 })).toEqual({ error: 'Quantidade inválida' })
  })
})

describe('debitDepix', () => {
  const depix = (id: string, quantity: number): Asset => asset({ id, kind: 'depix', label: 'DePix', quantity })

  it('baixa só do primeiro DePix e nunca passa de zero', () => {
    const list = [asset({ id: 'l' }), depix('d1', 1000), depix('d2', 500)]
    expect(debitDepix(list, 250).map((a) => a.quantity)).toEqual([0.01, 750, 500])
    expect(debitDepix(list, 2000).map((a) => a.quantity)).toEqual([0.01, 0, 500])
  })

  it('sem DePix cadastrado ou sem gasto, nada muda', () => {
    const list = [asset({ id: 'l' })]
    expect(debitDepix(list, 100).map((a) => a.quantity)).toEqual([0.01])
    expect(debitDepix([depix('d1', 100)], 0)[0].quantity).toBe(100)
    expect(debitDepix([depix('d1', 100)], -5)[0].quantity).toBe(100)
  })
})

describe('lbtcLots', () => {
  it('abertura é o saldo sem registro, com o custo que sobra do médio guardado', () => {
    // 0,01 BTC a 60.000 sem compra registrada: tudo é abertura, a 60.000.
    const abertura = asset({ quantity: 0.01, avgPriceUsd: 60_000, purchases: [] })
    const lotsAbertura = lbtcLots(abertura)
    expect(lotsAbertura).toHaveLength(1)
    expect(lotsAbertura[0].sats).toBe(1_000_000)
    expect(lotsAbertura[0].opening).toBe(true)
    expect(lotsAbertura[0].usdPerBtc).toBeCloseTo(60_000, 6)
    expect(lbtcOpeningAvg(abertura)).toBeCloseTo(60_000, 6)
    // 0,004 BTC de compra a 50.000 dentro de 0,01 BTC a 56.000 de média:
    // a abertura é o resto, 0,006 BTC, e o custo dela continua 60.000.
    const parcial = asset({
      quantity: 0.01,
      avgPriceUsd: 56_000,
      purchases: [priced('2024-05-01', 400_000, 50_000)],
    })
    expect(lbtcOpeningAvg(parcial)).toBeCloseTo(60_000, 6)
    const lotsParcial = lbtcLots(parcial)
    expect(lotsParcial).toHaveLength(2)
    expect(lotsParcial[0].sats).toBe(600_000)
    expect(lotsParcial[0].opening).toBe(true)
    expect(lotsParcial[0].usdPerBtc).toBeCloseTo(60_000, 6)
    expect(lotsParcial[1]).toEqual({ sats: 400_000, usdPerBtc: 50_000, date: '2024-05-01', opening: false })
  })

  it('ordem FIFO: abertura, depois as compras por data, sem data por último', () => {
    // Custo total 195 = 0,001×100.000 + 0,001×50.000 + 0,0005×90.000.
    const a = asset({
      quantity: 0.0025,
      avgPriceUsd: 78_000,
      purchases: [
        priced('2026-06-10', 100_000, 100_000),
        priced('2026-01-10', 100_000, 50_000),
        priced(undefined, 50_000, 90_000),
      ],
    })
    expect(lbtcLots(a).map((l) => l.date)).toEqual(['2026-01-10', '2026-06-10', undefined])
    expect(lbtcLots(a).map((l) => l.sats)).toEqual([100_000, 100_000, 50_000])
  })

  it('sem médio guardado, a abertura não tem custo conhecido', () => {
    const a = asset({ quantity: 0.01, avgPriceUsd: undefined, purchases: [] })
    expect(lbtcOpeningAvg(a)).toBeUndefined()
    expect(lbtcLots(a)).toEqual([{ sats: 1_000_000, opening: true }])
  })

  it('compra sem preço guardado não tem custo sem série; com série, o dia dá o custo', () => {
    const a = asset({
      quantity: 0.003,
      avgPriceUsd: 90_000,
      purchases: [lbtcPurchase('2026-12-01', 100_000), lbtcPurchase('2026-12-05', 100_000)],
    })
    expect(lbtcOpeningAvg(a)).toBeUndefined()
    // Os lotes existem, só sem custo — nunca NaN.
    expect(lbtcLots(a).every((l) => l.usdPerBtc === undefined || Number.isFinite(l.usdPerBtc))).toBe(true)
    expect(lbtcOutflowCost(a, 100_000)).toBeUndefined()
    // Com a série diária, o mercado do dia da compra vale: 90 mil e 95 mil.
    const btcUsd: [string, number][] = [
      ['2026-12-01', 90_000],
      ['2026-12-05', 95_000],
    ]
    expect(lbtcLots(a, btcUsd).map((l) => l.usdPerBtc)).toEqual([85_000, 90_000, 95_000])
    // Abertura: (0,003×90.000 − 90 − 95) ÷ 0,001 = 85.000.
    expect(lbtcOpeningAvg(a, btcUsd)).toBeCloseTo(85_000, 6)
    expect(lbtcOutflowCost(a, 100_000, btcUsd)).toBeCloseTo(85_000, 6)
  })
})

describe('purchaseUsdPerBtc', () => {
  const btcUsd: [string, number][] = [
    ['2026-12-01', 90_000],
    ['2026-12-05', 95_000],
  ]
  const usdcBrl: [string, number][] = [['2026-12-01', 5.5]]

  it('guardado vence; DePix usa o câmbio do dia; sem DePix, o mercado do dia', () => {
    // Guardado vence até com DePix e data.
    expect(purchaseUsdPerBtc({ date: '2026-12-01', sats: 100_000, depix: 550, usdPerBtc: 80_000 }, btcUsd, usdcBrl)).toBe(80_000)
    // 550 DePix a R$ 5,50 = US$ 100 por 0,001 BTC = US$ 100.000 por BTC.
    expect(purchaseUsdPerBtc({ date: '2026-12-01', sats: 100_000, depix: 550 }, btcUsd, usdcBrl)).toBeCloseTo(100_000, 6)
    // Sem DePix, mercado do dia: 95 mil em 2026-12-05.
    expect(purchaseUsdPerBtc({ date: '2026-12-05', sats: 100_000 }, btcUsd, usdcBrl)).toBe(95_000)
    // Sem data, sem preço guardado e sem DePix: nada, nunca inventado.
    expect(purchaseUsdPerBtc({ sats: 100_000 }, btcUsd, usdcBrl)).toBeUndefined()
    // Sem série, só o guardado vale.
    expect(purchaseUsdPerBtc({ date: '2026-12-01', sats: 100_000, depix: 550 })).toBeUndefined()
    expect(purchaseUsdPerBtc({ date: '2026-12-05', sats: 100_000 })).toBeUndefined()
  })
})

describe('lbtcOutflowCost', () => {
  it('custo FIFO do que sai: abertura primeiro, depois a compra mais velha', () => {
    const a = asset({
      quantity: 0.002,
      avgPriceUsd: 90_000,
      purchases: [priced('2026-12-01', 100_000, 80_000, 440)],
    })
    // Abertura 0,001 BTC a 100.000 (180 − 80 de custo) + 50.000 sats da compra a 80.000.
    expect(lbtcOutflowCost(a, 150_000)).toBeCloseTo(93_333.33, 2)
    // Só a abertura: 100.000.
    expect(lbtcOutflowCost(a, 100_000)).toBeCloseTo(100_000, 6)
  })

  it('nada quando o custo é desconhecido ou sai mais do que existe', () => {
    expect(lbtcOutflowCost(asset({ quantity: 0.01, avgPriceUsd: undefined, purchases: [] }), 100_000)).toBeUndefined()
    expect(lbtcOutflowCost(asset({ quantity: 0.002, avgPriceUsd: 90_000, purchases: [] }), 200_001)).toBeUndefined()
    expect(lbtcOutflowCost(asset({ quantity: 0.002, avgPriceUsd: 90_000, purchases: [] }), 0)).toBeUndefined()
    expect(lbtcOutflowCost(asset({ quantity: 0.002, avgPriceUsd: 90_000, purchases: [] }), 1.5)).toBeUndefined()
  })
})

describe('applyLbtcOutflow', () => {
  // Duas compras, 0,001 BTC a 50.000 e 0,001 BTC a 100.000: média 75.000.
  const duas = asset({
    quantity: 0.002,
    avgPriceUsd: 75_000,
    purchases: [priced('2026-01-10', 100_000, 50_000), priced('2026-06-10', 100_000, 100_000)],
  })

  it('diminuir consome a compra mais velha e o médio é o custo do que restou', () => {
    const r = applyLbtcOutflow(duas, 100_000)
    expect(r.consumedAvg).toBeCloseTo(50_000, 6)
    expect(r.avgPriceUsd).toBeCloseTo(100_000, 6)
    expect(r.purchases).toEqual([
      { date: '2026-01-10', sats: 100_000, usdPerBtc: 50_000, real: false, remainingSats: 0 },
      { date: '2026-06-10', sats: 100_000, usdPerBtc: 100_000, real: false },
    ])
  })

  it('diminuir pela metade de um lote deixa o resto dele e a média igual', () => {
    const r = applyLbtcOutflow(duas, 50_000)
    expect(r.consumedAvg).toBeCloseTo(50_000, 6)
    expect(r.avgPriceUsd).toBeCloseTo(83_333.33, 2)
    expect(r.purchases?.[0].remainingSats).toBe(50_000)
    expect(r.purchases?.[1]).toEqual({ date: '2026-06-10', sats: 100_000, usdPerBtc: 100_000, real: false })
  })

  it('zerar o saldo zera os lotes e tira o médio', () => {
    const r = applyLbtcOutflow(duas, 200_000)
    expect(r.avgPriceUsd).toBeUndefined()
    expect(r.purchases?.every((p) => p.remainingSats === 0)).toBe(true)
  })

  it('compra velha lançada depois abate a abertura, sem contar duas vezes', () => {
    // Saldo de abertura: 0,01 BTC a 60.000, sem registro.
    const abertura = asset({ quantity: 0.01, avgPriceUsd: 60_000, purchases: [] })
    // Detalhar 0,004 BTC que já estavam no saldo: primeiro baixa, depois volta como compra.
    const baixado = applyLbtcOutflow(abertura, 400_000)
    expect(baixado.avgPriceUsd).toBeCloseTo(60_000, 6)
    const meio = { ...abertura, quantity: 0.006, avgPriceUsd: baixado.avgPriceUsd, purchases: baixado.purchases }
    const plano = planLbtcEntry({
      reason: 'compra',
      entrySats: 400_000,
      depixPaid: 0,
      date: '2024-05-01',
    })
    expect('error' in plano).toBe(false)
    if ('error' in plano) return
    expect(plano.purchase).toEqual({ date: '2024-05-01', sats: 400_000 })
    const final = {
      ...meio,
      quantity: 0.01,
      purchases: [...(meio.purchases ?? []), plano.purchase].filter((p): p is NonNullable<typeof p> => !!p),
    }
    // A abertura caiu de 0,01 para 0,006 BTC, e a compra nova não guarda
    // preço — então o custo da abertura não dá mais para derivar.
    const lotsFinal = lbtcLots(final)
    expect(lotsFinal).toHaveLength(2)
    expect(lotsFinal[0].sats).toBe(600_000)
    expect(lotsFinal[0].opening).toBe(true)
    expect(lotsFinal[0].usdPerBtc).toBeUndefined()
    expect(lotsFinal[1]).toEqual({ sats: 400_000, date: '2024-05-01', opening: false })
  })
})

describe('applyLbtcSave', () => {
  const duas = asset({
    quantity: 0.002,
    avgPriceUsd: 75_000,
    purchases: [priced('2026-01-10', 100_000, 50_000), priced('2026-06-10', 100_000, 100_000)],
  })

  it('diminuir recomputa o médio dos lotes que restaram', () => {
    const salvo = applyLbtcSave(duas, { ...duas, quantity: 0.001 })
    expect(salvo.avgPriceUsd).toBeCloseTo(100_000, 6)
    expect(salvo.purchases?.[0].remainingSats).toBe(0)
  })

  it('médio editado à mão na mesma edição vence, mas os lotes são consumidos', () => {
    const salvo = applyLbtcSave(duas, { ...duas, quantity: 0.001, avgPriceUsd: 80_000 })
    expect(salvo.avgPriceUsd).toBe(80_000)
    expect(salvo.purchases?.[0].remainingSats).toBe(0)
  })

  it('diminuir com compra sem preço preserva o médio guardado, sem NaN', () => {
    const semPreco = asset({
      quantity: 0.002,
      avgPriceUsd: 75_000,
      purchases: [lbtcPurchase('2026-01-10', 100_000), lbtcPurchase('2026-06-10', 100_000)],
    })
    const salvo = applyLbtcSave(semPreco, { ...semPreco, quantity: 0.001 })
    expect(salvo.avgPriceUsd).toBe(75_000)
    expect(salvo.purchases?.[0].remainingSats).toBe(0)
  })

  it('aumentar ou mexer em outro tipo não passa pelos lotes', () => {
    const maior = { ...duas, quantity: 0.003 }
    expect(applyLbtcSave(duas, maior)).toBe(maior)
    expect(applyLbtcSave(duas, { ...duas, kind: 'lightning', quantity: 0.001 })).toEqual({
      ...duas,
      kind: 'lightning',
      quantity: 0.001,
    })
  })
})

describe('looksLikeLiquidTransfer', () => {
  it('sugere até 5% abaixo do saldo; acima ou longe, não', () => {
    expect(looksLikeLiquidTransfer(100_000, 100_000)).toBe(true)
    expect(looksLikeLiquidTransfer(95_000, 100_000)).toBe(true)
    expect(looksLikeLiquidTransfer(94_999, 100_000)).toBe(false)
    expect(looksLikeLiquidTransfer(100_001, 100_000)).toBe(false)
    expect(looksLikeLiquidTransfer(50_000, 100_000)).toBe(false)
    expect(looksLikeLiquidTransfer(0, 100_000)).toBe(false)
  })
})

describe('linkLiquidTransfer', () => {
  it('baixa o L-BTC, carrega o custo e registra a taxa', () => {
    const r = linkLiquidTransfer([onchain(), lbtc()], 'o', txid(1), 101_000)
    expect('error' in r).toBe(false)
    if ('error' in r) return
    const [o, l] = r.assets
    expect(l.quantity).toBeCloseTo(0.00099, 8)
    expect(o.liquidLinks).toHaveLength(1)
    expect(o.liquidLinks?.[0]).toEqual({
      txid: txid(1),
      lbtcId: 'l',
      sats: 101_000,
      feeSats: 1_000,
      usdPerBtc: 90_000,
      date: '2026-12-10',
    })
    // Sem taxa: saiu o que chegou.
    const semTaxa = linkLiquidTransfer([onchain(), lbtc()], 'o', txid(1), 100_000)
    expect('error' in semTaxa).toBe(false)
    if (!('error' in semTaxa)) expect(semTaxa.assets[0].liquidLinks?.[0].feeSats).toBe(0)
  })

  it('carrega o custo dos lotes que saíram e o médio fica o do que restou', () => {
    // 0,002 BTC a 90.000: abertura 0,001 BTC a 100.000 + compra 0,001 BTC a 80.000.
    const comCompra = lbtc({ purchases: [priced('2026-12-01', 100_000, 80_000, 440)] })
    const r = linkLiquidTransfer([onchain(), comCompra], 'o', txid(1), 101_000)
    expect('error' in r).toBe(false)
    if ('error' in r) return
    const [o, l] = r.assets
    // Saíram 0,001 BTC da abertura a 100.000 + 1.000 sats da compra a 80.000.
    expect(o.liquidLinks?.[0].usdPerBtc).toBeCloseTo(99_801.98, 2)
    // Restou só a compra, 99.000 sats a 80.000: médio 80.000.
    expect(l.quantity).toBeCloseTo(0.00099, 8)
    expect(l.avgPriceUsd).toBeCloseTo(80_000, 6)
    expect(l.purchases?.[0].remainingSats).toBe(99_000)
  })

  it('recusa maior que o saldo, menor que o que chegou e marcação repetida', () => {
    expect(linkLiquidTransfer([onchain(), lbtc()], 'o', txid(1), 200_001)).toEqual({
      error: 'Sats que saíram maiores que o saldo L-BTC',
    })
    expect(linkLiquidTransfer([onchain(), lbtc()], 'o', txid(1), 99_999)).toEqual({
      error: 'Saiu menos do que chegou — confira os sats que saíram do Liquid',
    })
    const once = linkLiquidTransfer([onchain(), lbtc()], 'o', txid(1), 100_000)
    expect('error' in once).toBe(false)
    if ('error' in once) return
    expect(linkLiquidTransfer(once.assets, 'o', txid(1), 100_000)).toEqual({
      error: 'Entrada já marcada como vinda do Liquid',
    })
  })

  it('marca mesmo sem custo conhecido: o link nasce sem preço e a quantidade baixa', () => {
    const semCusto = lbtc({ avgPriceUsd: undefined, purchases: [] })
    const r = linkLiquidTransfer([onchain(), semCusto], 'o', txid(1), 100_000)
    expect('error' in r).toBe(false)
    if ('error' in r) return
    const [o, l] = r.assets
    expect(l.quantity).toBeCloseTo(0.001, 8)
    expect(o.liquidLinks).toHaveLength(1)
    expect(o.liquidLinks?.[0]).toEqual({
      txid: txid(1),
      lbtcId: 'l',
      sats: 100_000,
      feeSats: 0,
      date: '2026-12-10',
    })
    expect('usdPerBtc' in (o.liquidLinks?.[0] ?? {})).toBe(false)
    // Desfazer sem custo guardado devolve só a quantidade; o médio fica.
    const back = unlinkLiquidTransfer(r.assets, 'o', txid(1))
    expect(back.find((a) => a.id === 'l')?.quantity).toBeCloseTo(0.002, 8)
    expect(back.find((a) => a.id === 'l')?.avgPriceUsd).toBeUndefined()
    expect(back.find((a) => a.id === 'o')?.liquidLinks).toBeUndefined()
  })

  it('com série, o custo do que saiu fica guardado no link sem aparecer na tela', () => {
    // Compra sem preço guardado, com DePix e data: o custo real é derivado.
    const btcUsd: [string, number][] = [['2026-12-01', 90_000]]
    const usdcBrl: [string, number][] = [['2026-12-01', 5.5]]
    const comCompra = lbtc({
      avgPriceUsd: undefined,
      quantity: 0.001,
      purchases: [lbtcPurchase('2026-12-01', 100_000, 550)],
    })
    const r = linkLiquidTransfer([onchain(), comCompra], 'o', txid(1), 100_000, btcUsd, usdcBrl)
    expect('error' in r).toBe(false)
    if ('error' in r) return
    // 550 DePix a R$ 5,50 = US$ 100.000 por BTC.
    expect(r.assets[0].liquidLinks?.[0].usdPerBtc).toBeCloseTo(100_000, 6)
    // Sem série, o mesmo link nasce sem preço — e marca do mesmo jeito.
    const semSerie = linkLiquidTransfer([onchain(), comCompra], 'o', txid(1), 100_000)
    expect('error' in semSerie).toBe(false)
    if (!('error' in semSerie)) expect('usdPerBtc' in (semSerie.assets[0].liquidLinks?.[0] ?? {})).toBe(false)
  })
})

describe('unlinkLiquidTransfer', () => {
  it('devolve o L-BTC, tira a marcação e devolve o médio de antes', () => {
    const compras = [priced('2026-12-01', 100_000, 80_000, 440)]
    const linked = linkLiquidTransfer([onchain(), lbtc({ purchases: compras })], 'o', txid(1), 101_000)
    expect('error' in linked).toBe(false)
    if ('error' in linked) return
    const back = unlinkLiquidTransfer(linked.assets, 'o', txid(1))
    expect(back.find((a) => a.id === 'l')?.quantity).toBeCloseTo(0.002, 8)
    expect(back.find((a) => a.id === 'l')?.avgPriceUsd).toBeCloseTo(90_000, 6)
    expect(back.find((a) => a.id === 'o')?.liquidLinks).toBeUndefined()
    // O registro da compra fica, com o que restou dela depois da saída;
    // os sats devolvidos voltam na abertura, ao custo do link.
    expect(back.find((a) => a.id === 'l')?.purchases).toEqual([{ ...compras[0], remainingSats: 99_000 }])
    // Desfazer o que não foi marcado não muda nada.
    expect(unlinkLiquidTransfer(back, 'o', txid(1))).toBe(back)
  })
})

describe('creditDepix', () => {
  it('devolve ao primeiro DePix; sem DePix, nada muda', () => {
    const depix: Asset = { id: 'd', kind: 'depix', label: 'DePix', quantity: 1000, avgPriceBrl: 0 }
    expect(creditDepix([depix], 350)[0].quantity).toBe(1350)
    expect(creditDepix([lbtc()], 350)).toEqual([lbtc()])
    expect(creditDepix([depix], 0)).toEqual([depix])
  })
})

describe('linkedPurchases', () => {
  const link = (n: number, sats: number, date: string): LinkedTransfer => ({
    txid: txid(n),
    lbtcId: 'l',
    sats,
    date,
    label: 'On-chain',
  })

  it('ligação de uma compra só marca só ela', () => {
    // O saldo já baixou pela ligação, como no app: 100.000 entraram, 60.000 saíram.
    const a = lbtc({ quantity: 0.0004, purchases: [lbtcPurchase('2026-12-01', 100_000, 550)] })
    expect(linkedPurchases(a, [link(1, 60_000, '2026-12-02')])).toEqual([{ index: 0, links: [link(1, 60_000, '2026-12-02')] }])
  })

  it('ligação que atravessa duas compras marca as duas', () => {
    const a = lbtc({
      quantity: 0.0003,
      purchases: [lbtcPurchase('2026-12-01', 100_000), lbtcPurchase('2026-12-02', 50_000)],
    })
    const l = link(1, 120_000, '2026-12-03')
    expect(linkedPurchases(a, [l])).toEqual([
      { index: 0, links: [l] },
      { index: 1, links: [l] },
    ])
  })

  it('ligação que saiu só da abertura não marca compra nenhuma', () => {
    // Abertura de 200.000, compra de 100.000, ligação de 150.000: o saldo
    // ficou em 150.000 e a compra segue inteira.
    const a = lbtc({ quantity: 0.0015, purchases: [lbtcPurchase('2026-12-01', 100_000)] })
    expect(linkedPurchases(a, [link(1, 150_000, '2026-12-02')])).toEqual([])
  })

  it('compra com data depois da entrada não existia quando os sats saíram', () => {
    const a = lbtc({
      quantity: 0.0005,
      purchases: [lbtcPurchase('2026-12-01', 100_000), lbtcPurchase('2026-12-10', 50_000)],
    })
    expect(linkedPurchases(a, [link(1, 100_000, '2026-12-05')]).map((x) => x.index)).toEqual([0])
  })

  it('compra já gasta continua marcada: o registro é da entrada, não do resto', () => {
    const a = lbtc({
      quantity: 0.0005,
      purchases: [{ ...lbtcPurchase('2026-12-01', 100_000, 550), remainingSats: 0 }, lbtcPurchase('2026-12-02', 50_000)],
    })
    expect(linkedPurchases(a, [link(1, 100_000, '2026-12-03')]).map((x) => x.index)).toEqual([0])
  })

  it('sem ligação ou sem compra, nada marcado', () => {
    const a = lbtc({ quantity: 0.001, purchases: [lbtcPurchase('2026-12-01', 100_000)] })
    expect(linkedPurchases(a, [])).toEqual([])
    expect(linkedPurchases(lbtc({ quantity: 0.001 }), [link(1, 50_000, '2026-12-02')])).toEqual([])
  })

  it('allLinkedTransfers junta as marcações com o rótulo do on-chain', () => {
    const linked = linkLiquidTransfer([onchain(), lbtc({ quantity: 0.001, purchases: [lbtcPurchase('2026-12-01', 100_000)] })], 'o', txid(1), 100_000)
    expect('error' in linked).toBe(false)
    if ('error' in linked) return
    expect(allLinkedTransfers(linked.assets)).toEqual([
      { txid: txid(1), lbtcId: 'l', sats: 100_000, date: '2026-12-10', label: 'On-chain' },
    ])
  })
})

describe('editLbtcPurchase', () => {
  const depix: Asset = { id: 'd', kind: 'depix', label: 'DePix', quantity: 1000, avgPriceBrl: 0 }
  const base = () =>
    lbtc({ quantity: 0.001, purchases: [lbtcPurchase('2026-12-01', 100_000, 350)] })

  it('editar sats ajusta o saldo pela diferença; sem resto, o lote some do registro', () => {
    const up = editLbtcPurchase([base(), depix], 'l', 0, { sats: 120_000, depix: 350, date: '2026-12-01' })
    expect('error' in up).toBe(false)
    if ('error' in up) return
    expect(up.assets.find((a) => a.id === 'l')?.quantity).toBeCloseTo(0.0012, 8)
    expect(up.assets.find((a) => a.id === 'l')?.purchases?.[0]).toEqual({ date: '2026-12-01', sats: 120_000, depix: 350 })
    const down = editLbtcPurchase([base(), depix], 'l', 0, { sats: 60_000, depix: 350, date: '2026-12-01' })
    expect('error' in down).toBe(false)
    if ('error' in down) return
    expect(down.assets.find((a) => a.id === 'l')?.quantity).toBeCloseTo(0.0006, 8)
  })

  it('editar DePix cobra a diferença, ou devolve; sem saldo, recusa', () => {
    const up = editLbtcPurchase([base(), depix], 'l', 0, { sats: 100_000, depix: 500, date: '2026-12-01' })
    expect('error' in up).toBe(false)
    if ('error' in up) return
    expect(up.assets.find((a) => a.id === 'd')?.quantity).toBe(850)
    const down = editLbtcPurchase([base(), depix], 'l', 0, { sats: 100_000, depix: 100, date: '2026-12-01' })
    expect('error' in down).toBe(false)
    if ('error' in down) return
    expect(down.assets.find((a) => a.id === 'd')?.quantity).toBe(1250)
    const semSaldo = editLbtcPurchase([base(), depix], 'l', 0, { sats: 100_000, depix: 2000, date: '2026-12-01' })
    expect(semSaldo).toEqual({ error: 'DePix pago maior que o saldo DePix (1.000).' })
  })

  it('editar data troca o dia; tirar a data deixa sem data', () => {
    const troca = editLbtcPurchase([base()], 'l', 0, { sats: 100_000, depix: 350, date: '2026-12-05' })
    expect('error' in troca).toBe(false)
    if ('error' in troca) return
    expect(troca.assets.find((a) => a.id === 'l')?.purchases?.[0].date).toBe('2026-12-05')
    const semData = editLbtcPurchase([base()], 'l', 0, { sats: 100_000, depix: 350 })
    expect('error' in semData).toBe(false)
    if ('error' in semData) return
    expect('date' in (semData.assets.find((a) => a.id === 'l')?.purchases?.[0] ?? {})).toBe(false)
  })

  it('editar compra já gasta: o teto é o que resta, o que saiu não volta', () => {
    const gasto = lbtc({
      quantity: 0.0004,
      purchases: [{ ...lbtcPurchase('2026-12-01', 100_000, 350), remainingSats: 40_000 }],
    })
    const r = editLbtcPurchase([gasto, depix], 'l', 0, { sats: 80_000, depix: 350, date: '2026-12-01' })
    expect('error' in r).toBe(false)
    if ('error' in r) return
    // 60.000 já saíram: de 80.000 novos, restam 20.000; o saldo cai 20.000.
    expect(r.assets.find((a) => a.id === 'l')?.quantity).toBeCloseTo(0.0002, 8)
    expect(r.assets.find((a) => a.id === 'l')?.purchases?.[0].remainingSats).toBe(20_000)
    const abaixo = editLbtcPurchase([gasto, depix], 'l', 0, { sats: 50_000, depix: 350, date: '2026-12-01' })
    expect('error' in abaixo).toBe(false)
    if ('error' in abaixo) return
    expect(abaixo.assets.find((a) => a.id === 'l')?.quantity).toBe(0)
    expect(abaixo.assets.find((a) => a.id === 'l')?.purchases?.[0].remainingSats).toBe(0)
  })

  it('preço guardado da compra antiga fica congelado; compra inexistente ou zero recusa', () => {
    const antiga = lbtc({
      quantity: 0.001,
      purchases: [{ date: '2026-12-01', sats: 100_000, depix: 350, usdPerBtc: 90_000, real: true }],
    })
    const r = editLbtcPurchase([antiga], 'l', 0, { sats: 110_000, depix: 350, date: '2026-12-01' })
    expect('error' in r).toBe(false)
    if ('error' in r) return
    expect(r.assets.find((a) => a.id === 'l')?.purchases?.[0]).toEqual({
      date: '2026-12-01',
      sats: 110_000,
      depix: 350,
      usdPerBtc: 90_000,
      real: true,
    })
    expect(editLbtcPurchase([base()], 'l', 3, { sats: 1 })).toEqual({ error: 'Compra não encontrada' })
    expect(editLbtcPurchase([base()], 'l', 0, { sats: 0 })).toEqual({ error: 'Quantidade inválida' })
  })
})

describe('deleteLbtcPurchase', () => {
  const depix: Asset = { id: 'd', kind: 'depix', label: 'DePix', quantity: 1000, avgPriceBrl: 0 }

  it('apagar devolve o DePix e tira o saldo; última compra some do registro', () => {
    const r = deleteLbtcPurchase(
      [lbtc({ quantity: 0.001, purchases: [lbtcPurchase('2026-12-01', 100_000, 350)] }), depix],
      'l',
      0,
    )
    expect('error' in r).toBe(false)
    if ('error' in r) return
    expect(r.assets.find((a) => a.id === 'l')?.quantity).toBe(0)
    expect(r.assets.find((a) => a.id === 'l')?.purchases).toBeUndefined()
    expect(r.assets.find((a) => a.id === 'd')?.quantity).toBe(1350)
  })

  it('apagar compra já gasta tira só o que resta; o que saiu fica onde está', () => {
    const gasto = lbtc({
      quantity: 0.0004,
      purchases: [{ ...lbtcPurchase('2026-12-01', 100_000, 350), remainingSats: 40_000 }],
    })
    const r = deleteLbtcPurchase([gasto, depix], 'l', 0)
    expect('error' in r).toBe(false)
    if ('error' in r) return
    expect(r.assets.find((a) => a.id === 'l')?.quantity).toBe(0)
    // O DePix volta inteiro: foi pago pela compra, não pelo que restou.
    expect(r.assets.find((a) => a.id === 'd')?.quantity).toBe(1350)
  })

  it('apagar compra ligada desmarca a transferência; a entrada on-chain fica', () => {
    const comCompra = lbtc({ quantity: 0.001, purchases: [lbtcPurchase('2026-12-01', 100_000, 550)] })
    const linked = linkLiquidTransfer([onchain(), comCompra], 'o', txid(1), 100_000)
    expect('error' in linked).toBe(false)
    if ('error' in linked) return
    const r = deleteLbtcPurchase([...linked.assets, depix], 'l', 0)
    expect('error' in r).toBe(false)
    if ('error' in r) return
    const on = r.assets.find((a) => a.id === 'o')
    expect(on?.liquidLinks).toBeUndefined()
    // A entrada continua no histórico, como entrada comum.
    expect(on?.txHistory?.events).toHaveLength(1)
    expect(on?.txHistory?.events[0].kind).toBe('receive')
    expect(r.assets.find((a) => a.id === 'l')?.purchases).toBeUndefined()
    expect(r.assets.find((a) => a.id === 'd')?.quantity).toBe(1550)
  })

  it('apagar compra sem ligação não toca nas ligações das outras', () => {
    const on50: Asset = onchain({
      txHistory: {
        source: 'x',
        counts: [],
        events: [
          {
            txid: txid(2),
            kind: 'receive',
            netSats: 50_000,
            inSats: 50_000,
            outSats: 0,
            feeSats: 0,
            confirmed: true,
            time: Math.floor(new Date('2026-12-03T12:00:00').getTime() / 1000),
            refs: ['0/0'],
          } satisfies BtcTxEvent,
        ],
      },
    })
    const comCompras = lbtc({
      quantity: 0.0015,
      purchases: [lbtcPurchase('2026-12-01', 100_000), lbtcPurchase('2026-12-02', 50_000)],
    })
    const linked = linkLiquidTransfer([on50, comCompras], 'o', txid(2), 50_000)
    expect('error' in linked).toBe(false)
    if ('error' in linked) return
    // A ligação consumiu a compra mais velha; apagar a mais nova não a toca.
    const r = deleteLbtcPurchase(linked.assets, 'l', 1)
    expect('error' in r).toBe(false)
    if ('error' in r) return
    expect(r.assets.find((a) => a.id === 'o')?.liquidLinks).toHaveLength(1)
    // Saldo era 100.000 depois da ligação; apagar B (50.000) deixa 50.000.
    expect(r.assets.find((a) => a.id === 'l')?.quantity).toBeCloseTo(0.0005, 8)
    expect(r.assets.find((a) => a.id === 'l')?.purchases).toHaveLength(1)
  })
})
