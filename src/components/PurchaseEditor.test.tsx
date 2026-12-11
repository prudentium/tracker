import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { LinkedTransfer } from '../lib/liquid'
import type { LbtcPurchase } from '../lib/types'
import PurchaseEditor from './PurchaseEditor'

// Tudo inventado: nenhuma compra, transferência ou saldo de ninguém.
const purchase: LbtcPurchase = { date: '2026-12-01', sats: 100_000, depix: 350 }
const linked: LinkedTransfer[] = [{ txid: 'a', lbtcId: 'l', sats: 100_000, date: '2026-12-03', label: 'On-chain' }]

const render = (over: Partial<{ purchase: LbtcPurchase; linked: LinkedTransfer[]; depixBalance?: number }> = {}) =>
  renderToStaticMarkup(
    <PurchaseEditor
      purchase={over.purchase ?? purchase}
      linked={over.linked ?? []}
      depixBalance={'depixBalance' in over ? over.depixBalance : 1000}
      onSave={() => undefined}
      onDelete={() => {}}
      onClose={() => {}}
    />,
  )

describe('PurchaseEditor', () => {
  it('campos pré-preenchidos, com eco em BTC e saldo DePix', () => {
    const html = render()
    expect(html).toContain('Editar compra')
    expect(html).toContain('value="100000"')
    expect(html).toContain('≈ 0,001 BTC')
    expect(html).toContain('value="2026-12-01"')
    expect(html).toContain('value="350"')
    expect(html).toContain('Sai do seu DePix (saldo 1.000,00).')
    expect(html).toContain('Salvar')
    expect(html).toContain('Apagar compra')
    expect(html).toContain('Apagar aqui não apaga os backups já exportados.')
  })

  it('aviso da transferência ligada, com a entrada e o que acontece ao apagar', () => {
    const html = render({ linked })
    expect(html).toContain('Esta compra tem uma transferência ligada:')
    expect(html).toContain('On-chain · 03/12/2026 · 100.000 sats enviados.')
    expect(html).toContain('a marcação será desfeita e a entrada fica como entrada comum')
    expect(html).toContain('A entrada on-chain não é apagada.')
    expect(render()).not.toContain('transferência ligada')
  })

  it('compra sem data marca "Não sei a data"; sem DePix, sem saldo DePix', () => {
    const html = render({ purchase: { sats: 50_000 }, depixBalance: undefined })
    expect(html).toContain('Não sei a data')
    expect(html).toContain('aria-checked="true"')
    expect(html).toContain('Sem ativo DePix cadastrado: o saldo não será baixado.')
    expect(html).not.toContain('value="2026-12-01"')
  })
})
