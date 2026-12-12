/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    // Installable app + offline app shell (service worker in src/sw/sw.ts).
    // Only in production builds; the dev server and UI tests run without it.
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src/sw',
      filename: 'sw.ts',
      registerType: 'autoUpdate',
      injectRegister: false,
      devOptions: { enabled: false },
      injectManifest: {
        globPatterns: ['**/*.{js,css,html,woff2,png,svg,webmanifest}'],
      },
      manifest: {
        name: 'Tap Thali',
        short_name: 'Tap Thali',
        description: 'Tap Thali: QR table ordering for restaurants',
        start_url: '/owner',
        scope: '/',
        display: 'standalone',
        orientation: 'any',
        background_color: '#121223',
        theme_color: '#FF7622',
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
    }),
  ],
  server: {
    host: true,
    // Local testing on a phone: the phone opens http://<laptop-ip>:5173 and reaches the
    // local Supabase THROUGH this dev server, so port 54321 never has to be reachable.
    // Use VITE_SUPABASE_URL=http://<laptop-ip>:5173/sb in .env for that. (Dev server only.)
    proxy: {
      '/sb': {
        target: 'http://127.0.0.1:54321',
        changeOrigin: true,
        ws: true,
        rewrite: (path) => path.replace(/^\/sb/, ''),
      },
    },
  },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}', 'supabase/functions/**/*.test.ts'],
    setupFiles: ['src/test-setup.ts'],
  },
});
