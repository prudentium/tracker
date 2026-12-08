import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// base relativo ('./') para funcionar em qualquer subcaminho do GitHub Pages
// (ex.: https://usuario.github.io/carteira/).
export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss()],
  server: { allowedHosts: true },
  build: { outDir: 'dist', sourcemap: false },
})
