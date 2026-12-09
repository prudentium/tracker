import type { ReactNode } from 'react'
import type { AssetKind } from '../lib/types'

/**
 * Disco cheio de cada moeda, desenhado aqui em SVG inline: nada vem de CDN
 * (um servidor de ícones saberia quais moedas o app desenha), nada é logo
 * copiado. BTC é símbolo da comunidade, sem dono; Lightning também não tem
 * marca única; L-BTC e DePix não publicam kit nem licença, e o USDC da
 * Circle não pode ser alterado nem cercado de badge — então o dólar é
 * desenho nosso, não o logo dela. A rede entra só onde há ambiguidade real:
 * gota no L-BTC, quadrado branco da Base no USDC.
 *
 * Decoração ao lado do nome, sempre: aria-hidden, e no modo oculto o ícone
 * fica, porque o nome do ativo já está visível na linha — esconder só o
 * disco não protegeria nada. Se um dia o modo oculto esconder nomes, os
 * discos têm de virar neutros junto.
 */

const stroke = {
  fill: 'none',
  stroke: '#fff',
  strokeWidth: 2.3,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
} as const

/** ₿ em caminho próprio, não o caractere: cobertura varia por fonte. */
const bitcoin = (
  <g {...stroke}>
    <path d="M10.6 2.4v2.6M13.4 2.4v2.6M10.6 19v2.6M13.4 19v2.6" />
    <path d="M8.2 5v14" />
    <path d="M8.2 5h4.7a3.5 3.5 0 0 1 0 7H8.2" />
    <path d="M8.2 12h5.5a3.5 3.5 0 0 1 0 7H8.2" />
  </g>
)

const COINS: Record<AssetKind, { disc: string; glyph: ReactNode; badge?: { disc: string; glyph: ReactNode } }> = {
  'btc-onchain': { disc: '#f7931a', glyph: bitcoin },
  lbtc: {
    disc: '#f7931a',
    glyph: bitcoin,
    badge: {
      disc: '#0e7c86',
      glyph: <path fill="#fff" d="M12 3c3.5 4.2 6 7.6 6 11a6 6 0 1 1-12 0c0-3.4 2.5-6.8 6-11z" />,
    },
  },
  lightning: {
    disc: '#7b2ff7',
    glyph: <path fill="#ffd60a" d="M13.2 2 4.5 13.5H11L9.5 22 19 10h-6.5z" />,
  },
  'usdc-base': {
    disc: '#2775ca',
    glyph: (
      <g {...stroke}>
        <path d="M12 2.8v18.4" />
        <path d="M16.4 6.6c-.9-1.3-2.4-2-4.4-2-2.7 0-4.5 1.5-4.5 3.7 0 5 9 2.9 9 7.4 0 2.2-2 3.7-4.7 3.7-2 0-3.7-.8-4.6-2.3" />
      </g>
    ),
    // Quadrado branco: a marca atual da Base sobre escuro, não o "b" antigo.
    badge: { disc: '#0052ff', glyph: <rect x="7" y="7" width="10" height="10" rx="1.5" fill="#fff" /> },
  },
  depix: {
    disc: '#00a98f',
    glyph: <path fill="#fff" d="M12 3.5 20.5 12 12 20.5 3.5 12z" />,
  },
}

export default function AssetIcon({ kind, size = 40 }: { kind: AssetKind; size?: number }) {
  const coin = COINS[kind]
  const badge = Math.max(14, Math.round(size * 0.42))
  return (
    <span aria-hidden className="relative inline-flex shrink-0" style={{ width: size, height: size }}>
      <svg aria-hidden viewBox="0 0 24 24" width={size} height={size} className="rounded-full" style={{ background: coin.disc }}>
        {/* Glifo com respiro dentro do disco, como no mock aprovado. */}
        <g transform="translate(2.6 2.6) scale(0.783)">{coin.glyph}</g>
      </svg>
      {coin.badge && (
        <svg
          aria-hidden
          viewBox="0 0 24 24"
          width={badge}
          height={badge}
          className="absolute -right-0.5 -bottom-0.5 rounded-full"
          style={{ background: coin.badge.disc, boxShadow: '0 0 0 2px #1c1c1e' }}
        >
          <g transform="translate(3 3) scale(0.75)">{coin.badge.glyph}</g>
        </svg>
      )}
    </span>
  )
}
