import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import SaveFailedBanner from './SaveFailedBanner'

describe('SaveFailedBanner', () => {
  it('botão de backup e dispensar, com alvos de 44 pt', () => {
    const html = renderToStaticMarkup(<SaveFailedBanner onBackup={async () => {}} onDismiss={() => {}} />)
    expect(html).toContain('Não foi possível salvar. O cofre anterior continua intacto.')
    expect(html).toContain('Fazer backup agora')
    expect(html).toContain('aria-label="Dispensar aviso"')
    expect(html).toContain('min-h-11')
    expect(html).toContain('size-11')
  })
})
