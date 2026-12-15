import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      // Atualiza o Service Worker automaticamente assim que uma nova versão é publicada na Vercel.
      registerType: 'autoUpdate',
      // Gera o registerSW.js (servido com no-cache pelo vercel.json).
      injectRegister: 'script',
      includeAssets: ['favicon.svg', 'apple-touch-icon.png', 'icons/*.png', 'icons/*.svg'],
      manifest: {
        name: 'PalcoVS — Multipista para Palco',
        short_name: 'PalcoVS',
        description:
          'Player multipista offline para palco: stems, mudança de tom e velocidade, letras sincronizadas e cifras transponíveis.',
        lang: 'pt-BR',
        dir: 'ltr',
        start_url: '/',
        scope: '/',
        id: '/',
        display: 'standalone',
        orientation: 'portrait',
        theme_color: '#09090b',
        background_color: '#09090b',
        categories: ['music', 'entertainment', 'productivity'],
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          { src: '/icons/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
        ],
      },
      workbox: {
        // Pré-cache de TODOS os assets estáticos (inclui o AudioWorklet e eventuais .wasm),
        // garantindo funcionamento 100% offline após o primeiro acesso.
        globPatterns: ['**/*.{js,mjs,css,html,svg,png,ico,webmanifest,wasm,woff2,json}'],
        maximumFileSizeToCacheInBytes: 10 * 1024 * 1024,
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//],
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: true,
      },
      devOptions: {
        enabled: false,
      },
    }),
  ],
  worker: {
    // O AudioWorklet é carregado como módulo ES (addModule), então o bundle do worker precisa ser ESM.
    format: 'es',
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
