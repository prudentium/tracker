import { describe, expect, it } from 'vitest'
import type { Asset, BtcTxEvent } from './types'
import {
  applyLbtcOutflow,
  applyLbtcSave,
  carriedCostUsdPerBtc,
  debitDepix,
  lbtcLots,
  lbtcOpeningAvg,
  lbtcOutflowCost,
  lbtcPurchase,
  lbtcWeightedAvgCost,
  linkLiquidTransfer,
  looksLikeLiquidTransfer,
  planLbtcEntry,
  realCostUsdPerBtc,
  unlinkLiquidTransfer,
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
    const semData = lbtcPurchase(undefined, 100_000, 90_000)
    expect(semData.date).toBeUndefined()
    expect('date' in semData).toBe(false)
    expect(semData).toEqual({ sats: 100_000, usdPerBtc: 90_000, real: false })
    expect(lbtcPurchase('2026-12-10', 100_000, 90_000).date).toBe('2026-12-10')
  })

  it('real só com DePix pago; sem ele, mercado na entrada', () => {
    expect(lbtcPurchase('2026-12-10', 100_000, 100_000, 550)).toEqual({
      date: '2026-12-10',
      sats: 100_000,
      depix: 550,
      usdPerBtc: 100_000,
      real: true,
    })
    expect(lbtcPurchase('2026-12-10', 100_000, 90_000)).toEqual({
      date: '2026-12-10',
      sats: 100_000,
      usdPerBtc: 90_000,
      real: false,
    })
    const semDepix = lbtcPurchase('2026-12-10', 100_000, 90_000, 0)
    expect(semDepix.real).toBe(false)
    expect(semDepix.depix).toBeUndefined()
    expect('depix' in semDepix).toBe(false)
  })
})

describe('planLbtcEntry', () => {
  // Criação: saldo antigo zero. Aumento: 0,001 BTC a US$ 80.000 de média.
  const criar = { entrySats: 100_000, oldQuantityBtc: 0, oldAvgUsd: 0, fieldPriceUsd: 90_000, depixPaid: 0 }
  const aumentar = { ...criar, oldQuantityBtc: 0.001, oldAvgUsd: 80_000 }

  it('criação como compra vira registro com data; sem data, fica sem data', () => {
    expect(planLbtcEntry({ ...criar, reason: 'compra', date: '2026-12-10' })).toEqual({
      avgPriceUsd: 90_000,
      purchase: { date: '2026-12-10', sats: 100_000, usdPerBtc: 90_000, real: false },
    })
    const semData = planLbtcEntry({ ...criar, reason: 'compra' })
    expect(semData).toEqual({
      avgPriceUsd: 90_000,
      purchase: { sats: 100_000, usdPerBtc: 90_000, real: false },
    })
    expect('date' in (semData as { purchase: object }).purchase).toBe(false)
  })

  it('criação como compra com DePix: custo real, débito e registro real', () => {
    // 550 DePix a R$ 5,50 por dólar = US$ 100 por 0,001 BTC.
    expect(
      planLbtcEntry({ ...criar, reason: 'compra', date: '2026-12-10', depixPaid: 550, depixBalance: 1000, fxBrlPerUsd: 5.5 }),
    ).toEqual({
      avgPriceUsd: 100_000,
      purchase: { date: '2026-12-10', sats: 100_000, depix: 550, usdPerBtc: 100_000, real: true },
      depixSpent: 550,
    })
  })

  it('criação como compra recusa sem preço, DePix maior que o saldo e sem câmbio', () => {
    expect(planLbtcEntry({ ...criar, reason: 'compra', fieldPriceUsd: 0 })).toEqual({ error: 'Informe o preço dessa compra' })
    expect(planLbtcEntry({ ...criar, reason: 'compra', fieldPriceUsd: Number.NaN })).toEqual({ error: 'Informe o preço dessa compra' })
    expect(
      planLbtcEntry({ ...criar, reason: 'compra', depixPaid: 1001, depixBalance: 1000, fxBrlPerUsd: 5.5 }),
    ).toEqual({ error: 'DePix pago maior que o saldo DePix (1.000).' })
    expect(planLbtcEntry({ ...criar, reason: 'compra', depixPaid: 550 })).toEqual({
      error: 'Sem câmbio guardado para esse dia. Atualize os preços e tente de novo, ou apague o DePix pago para usar o mercado do dia.',
    })
    expect(planLbtcEntry({ ...criar, reason: 'compra', depixPaid: Number.NaN })).toEqual({ error: 'DePix pago inválido' })
  })

  it('criação como transferência carrega o custo antigo; sem ele, o médio fica sem valor', () => {
    expect(planLbtcEntry({ ...criar, reason: 'transferencia', fieldPriceUsd: 70_000 })).toEqual({ avgPriceUsd: 70_000 })
    expect(planLbtcEntry({ ...criar, reason: 'transferencia', fieldPriceUsd: 0 })).toEqual({})
    expect(planLbtcEntry({ ...criar, reason: 'transferencia', fieldPriceUsd: Number.NaN })).toEqual({})
  })

  it('criação como abertura é só o saldo com o médio do campo, sem registro', () => {
    expect(planLbtcEntry({ ...criar, reason: 'abertura', fieldPriceUsd: 70_000 })).toEqual({ avgPriceUsd: 70_000 })
    expect(planLbtcEntry({ ...criar, reason: 'abertura', fieldPriceUsd: 0 })).toEqual({})
  })

  it('aumento usa a mesma regra: compra pondera a média, transferência exige o custo antigo', () => {
    // 0,001 BTC a 80.000 + 0,001 BTC a 100.000 = média 90.000.
    expect(planLbtcEntry({ ...aumentar, reason: 'compra', date: '2026-12-10', fieldPriceUsd: 100_000 })).toEqual({
      avgPriceUsd: 90_000,
      purchase: { date: '2026-12-10', sats: 100_000, usdPerBtc: 100_000, real: false },
    })
    expect(planLbtcEntry({ ...aumentar, reason: 'transferencia', fieldPriceUsd: 0 })).toEqual({
      error: 'Informe o custo antigo dessa parte',
    })
    expect(planLbtcEntry({ ...aumentar, reason: 'transferencia', fieldPriceUsd: 70_000 })).toEqual({ avgPriceUsd: 75_000 })
  })

  it('só corrigir não toca na média nem cria registro; sem entrada, recusa', () => {
    expect(planLbtcEntry({ ...aumentar, reason: 'manter', fieldPriceUsd: 1 })).toEqual({ avgPriceUsd: 80_000 })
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
      purchases: [lbtcPurchase('2024-05-01', 400_000, 50_000)],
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
        lbtcPurchase('2026-06-10', 100_000, 100_000),
        lbtcPurchase('2026-01-10', 100_000, 50_000),
        lbtcPurchase(undefined, 50_000, 90_000),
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
})

describe('lbtcOutflowCost', () => {
  it('custo FIFO do que sai: abertura primeiro, depois a compra mais velha', () => {
    const a = asset({
      quantity: 0.002,
      avgPriceUsd: 90_000,
      purchases: [lbtcPurchase('2026-12-01', 100_000, 80_000, 440)],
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
    purchases: [lbtcPurchase('2026-01-10', 100_000, 50_000), lbtcPurchase('2026-06-10', 100_000, 100_000)],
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
      oldQuantityBtc: 0.006,
      oldAvgUsd: 60_000,
      fieldPriceUsd: 50_000,
      depixPaid: 0,
      date: '2024-05-01',
    })
    expect('error' in plano).toBe(false)
    if ('error' in plano) return
    expect(plano.avgPriceUsd).toBeCloseTo(56_000, 6)
    const final = {
      ...meio,
      quantity: 0.01,
      avgPriceUsd: plano.avgPriceUsd,
      purchases: [...(meio.purchases ?? []), plano.purchase].filter((p): p is NonNullable<typeof p> => !!p),
    }
    // A abertura caiu de 0,01 para 0,006 BTC, e o custo dela continua 60.000.
    const lotsFinal = lbtcLots(final)
    expect(lotsFinal).toHaveLength(2)
    expect(lotsFinal[0].sats).toBe(600_000)
    expect(lotsFinal[0].opening).toBe(true)
    expect(lotsFinal[0].usdPerBtc).toBeCloseTo(60_000, 6)
    expect(lotsFinal[1]).toEqual({ sats: 400_000, usdPerBtc: 50_000, date: '2024-05-01', opening: false })
  })
})

describe('applyLbtcSave', () => {
  const duas = asset({
    quantity: 0.002,
    avgPriceUsd: 75_000,
    purchases: [lbtcPurchase('2026-01-10', 100_000, 50_000), lbtcPurchase('2026-06-10', 100_000, 100_000)],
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

describe('lbtcWeightedAvgCost', () => {
  it('média só do que restou das compras, não de tudo que já passou', () => {
    const compras = [
      { ...lbtcPurchase('2026-01-10', 100_000, 50_000), remainingSats: 0 },
      lbtcPurchase('2026-06-10', 100_000, 100_000),
    ]
    expect(lbtcWeightedAvgCost(compras)).toBe(100_000)
  })
})

describe('carriedCostUsdPerBtc', () => {
  it('médio informado vence; sem ele, a média das compras; sem nada, nada', () => {
    expect(carriedCostUsdPerBtc(lbtc())).toBe(90_000)
    const compras = lbtc({
      avgPriceUsd: undefined,
      purchases: [
        lbtcPurchase('2026-12-01', 100_000, 80_000, 440),
        lbtcPurchase('2026-12-05', 100_000, 100_000, 550),
      ],
    })
    expect(carriedCostUsdPerBtc(compras)).toBe(90_000)
    expect(lbtcWeightedAvgCost([])).toBeUndefined()
    expect(carriedCostUsdPerBtc(lbtc({ avgPriceUsd: undefined, purchases: [] }))).toBeUndefined()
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
    const comCompra = lbtc({ purchases: [lbtcPurchase('2026-12-01', 100_000, 80_000, 440)] })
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

  it('recusa sem custo conhecido no L-BTC', () => {
    const semCusto = lbtc({ avgPriceUsd: undefined, purchases: [] })
    expect(linkLiquidTransfer([onchain(), semCusto], 'o', txid(1), 100_000)).toEqual({
      error: 'O L-BTC não tem custo conhecido para carregar — registre compras ou informe o médio',
    })
  })
})

describe('unlinkLiquidTransfer', () => {
  it('devolve o L-BTC, tira a marcação e devolve o médio de antes', () => {
    const compras = [lbtcPurchase('2026-12-01', 100_000, 80_000, 440)]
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
