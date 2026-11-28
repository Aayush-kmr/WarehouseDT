import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

// One self-contained index.html so WKWebView can load it from the app bundle
// (file:// pages cannot load separate module scripts).
export default defineConfig({
  base: './',
  plugins: [viteSingleFile()],
  server: { fs: { allow: ['..'] }, host: true },
  build: { target: 'es2022', chunkSizeWarningLimit: 2000 },
});
