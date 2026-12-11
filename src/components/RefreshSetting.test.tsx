import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import RefreshSetting from './RefreshSetting'

describe('RefreshSetting', () => {
  it('interruptor com alvo mínimo de 44 pt', () => {
    const html = renderToStaticMarkup(
      <RefreshSetting manualOnly={false} refreshing={false} onManualOnly={() => {}} onFullScan={() => {}} />,
    )
    // O botão do interruptor tem 44 pt de altura, mesmo tamanho do olho.
    expect(html).toContain('role="switch"')
    expect(html).toMatch(/h-11 w-13/)
    // O botão do interruptor continua redondo e desliza para a direita ligado.
    const on = renderToStaticMarkup(
      <RefreshSetting manualOnly refreshing={false} onManualOnly={() => {}} onFullScan={() => {}} />,
    )
    expect(on).toContain('translate-x-3')
    expect(on).toContain('size-9')
  })
})
