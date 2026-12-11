import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import Segmented from './Segmented'

describe('Segmented', () => {
  it('pílulas com alvo mínimo de 44 pt', () => {
    const html = renderToStaticMarkup(
      <Segmented
        value="a"
        onChange={() => {}}
        label="Teste"
        options={[
          ['a', 'A'],
          ['b', 'B'],
        ]}
      />,
    )
    // Cada opção com min-h-11.
    expect(html.match(/min-h-11/g)?.length).toBe(2)
  })
})
