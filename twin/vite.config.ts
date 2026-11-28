import { defineConfig } from 'vite';

// Builds a folder (dist/) that the iOS app serves from homedt://twin/. Everything is local: models
// and env come from public/, the KTX2 transcoder is emitted by Vite from three's KTX2Loader
// (new URL(..., import.meta.url)), and the meshopt decoder is bundled into the JS.
export default defineConfig({
  base: './',
  server: { fs: { allow: ['..'] }, host: true },
  build: { target: 'es2022', chunkSizeWarningLimit: 2000, assetsInlineLimit: 0 },
});
