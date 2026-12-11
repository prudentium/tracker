import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { CryptoSession } from '../lib/crypto'
import { emptyVault } from '../lib/types'
import DataActions from './DataActions'

// Sessão falsa: nada aqui cifra na renderização — só os cliques cifram.
const session = { key: {} as CryptoKey, salt: new Uint8Array(16), iterations: 600_000 } as CryptoSession

const render = () =>
  renderToStaticMarkup(
    <DataActions
      data={emptyVault()}
      session={session}
      onReplace={async () => {}}
      onChangePassword={async () => {}}
      onBackup={() => {}}
      saveFailed={false}
      onDrainSave={async () => {}}
      onNotice={() => {}}
    />,
  )

describe('DataActions', () => {
  it('mostra as quatro ações de dados', () => {
    const html = render()
    expect(html).toContain('Exportar CSV')
    expect(html).toContain('Baixar backup cifrado')
    expect(html).toContain('Restaurar backup')
    expect(html).toContain('Trocar senha')
  })

  it('o CSV avisa que o arquivo é texto aberto, antes de exportar', () => {
    const html = render()
    expect(html).toContain('O CSV traz seus saldos e valores em texto aberto')
  })
})
