import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// base relativo ('./') para funcionar em qualquer subcaminho do GitHub Pages
// (ex.: https://usuario.github.io/vigia/).
export default defineConfig({
  base: './',
  plugins: [
    react(),
    tailwindcss(),
    // CSP só no build (o servidor de desenvolvimento usa scripts inline).
    // Limite do GitHub Pages: a CSP vem por meta, e `frame-ancestors`
    // é ignorado em meta — só valeria num cabeçalho de resposta, que o
    // Pages não deixa o app definir. Não há o que "corrigir" aqui sem
    // sair do Pages; o app também não carrega nada de fora que um
    // iframe alheio pudesse sequestrar (tudo é `self`).
    {
      name: 'csp',
      apply: 'build',
      transformIndexHtml: () => [
        {
          tag: 'meta',
          injectTo: 'head-prepend',
          attrs: {
            'http-equiv': 'Content-Security-Policy',
            content:
              "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' https://api.coingecko.com https://mainnet.base.org https://mempool.space https://blockstream.info; object-src 'none'; base-uri 'none'; form-action 'none'",
          },
        },
      ],
    },
  ],
  server: { allowedHosts: true },
  build: { outDir: 'dist', sourcemap: false },
})
