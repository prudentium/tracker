import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { AssetKind } from '../lib/types'
import AssetIcon from './AssetIcon'

const KINDS: AssetKind[] = ['btc-onchain', 'usdc-base', 'lbtc', 'lightning', 'depix']

describe('AssetIcon', () => {
  it('desenha os cinco discos localmente, sem rede e sem repetir o nome', () => {
    const html = KINDS.map((k) => renderToStaticMarkup(<AssetIcon kind={k} />))
    for (const h of html) {
      expect(h).toContain('aria-hidden="true"')
      expect(h).not.toMatch(/https?:|<img|url\(/)
    }
    expect(new Set(html).size).toBe(KINDS.length)
  })
})
