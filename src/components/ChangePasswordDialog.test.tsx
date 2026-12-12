import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import ChangePasswordDialog from './ChangePasswordDialog'

describe('ChangePasswordDialog', () => {
  it('hint do mínimo de 12 caracteres visível antes do erro', () => {
    const html = renderToStaticMarkup(
      <ChangePasswordDialog onClose={() => {}} onChangePassword={async () => {}} />,
    )
    expect(html).toContain('Trocar senha')
    expect(html).toContain('Senha nova')
    expect(html).toContain('Use pelo menos 12 caracteres')
    expect(html).toContain('Senhas muito comuns não são aceitas')
  })
})
