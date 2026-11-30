import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  base: './',
  build: { target: 'es2020', chunkSizeWarningLimit: 2500 },
  plugins: [
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: false,
      includeAssets: ['icon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'Nexus 360 Scanner',
        short_name: 'N360 Scanner',
        description: 'Escáner de documentos personal: escanea, recorta, limpia y exporta a PDF.',
        lang: 'es-MX',
        start_url: './',
        scope: './',
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#F3F6F8',
        theme_color: '#13233F',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,mjs,css,html,svg,png,woff2}'],
        globIgnores: ['ocr/**'],
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
        navigateFallback: 'index.html',
        // Cada versión nueva se activa de inmediato (sin esperar a cerrar la app).
        skipWaiting: true,
        clientsClaim: true,
        importScripts: ['sw-reload.js'],
        runtimeCaching: [{
          // Archivos del OCR: se guardan la primera vez que se usan.
          urlPattern: ({ url }) => url.pathname.includes('/ocr/'),
          handler: 'CacheFirst',
          options: { cacheName: 'n360-ocr', expiration: { maxEntries: 10 } },
        }],
      },
    }),
  ],
});
