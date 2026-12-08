import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

// En GitHub Pages la app vive en /StockPOS/; el workflow define BASE_PATH.
const base = process.env.BASE_PATH ?? '/';
// Versión para el registro de errores: commit corto y fecha de la publicación.
const version = `${(process.env.GITHUB_SHA ?? 'local').slice(0, 7)}-${new Date().toISOString().slice(0, 10)}`;

export default defineConfig({
  base,
  define: { __APP_VERSION__: JSON.stringify(version) },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: false, // se registra desde App, cuando la pantalla de carga ya se fue
      includeAssets: ['icon.svg'],
      manifest: {
        name: 'StockPOS',
        short_name: 'StockPOS',
        description: 'Inventario, punto de venta, ponches y nómina',
        lang: 'es-PR',
        theme_color: '#2b3a52',
        background_color: '#2b3a52',
        display: 'standalone',
        orientation: 'any',
        start_url: base,
        scope: base,
        icons: [
          { src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any maskable' },
        ],
      },
      workbox: { maximumFileSizeToCacheInBytes: 6 * 1024 * 1024, navigateFallback: `${base}index.html` },
    }),
  ],
  test: {
    environment: 'node',
    setupFiles: ['./src/test/setup.ts'],
  },
});
