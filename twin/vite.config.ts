import { defineConfig, type Plugin } from 'vite';
import { appendFileSync, mkdirSync } from 'node:fs';

/** Dev server only: `?perf=1` pages POST their samples here; they land in shots/device/safari-perf.jsonl. */
function perfLog(): Plugin {
  return {
    name: 'homedt-perf-log',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__perf', (req, res) => {
        if (req.method !== 'POST') return void res.writeHead(405).end();
        let body = '';
        req.on('data', (c) => (body += c));
        req.on('end', () => {
          try {
            const line = JSON.stringify({ at: new Date().toISOString(), from: req.socket.remoteAddress, ...JSON.parse(body) });
            mkdirSync('shots/device', { recursive: true });
            appendFileSync('shots/device/safari-perf.jsonl', line + '\n');
          } catch {
            /* not JSON */
          }
          res.writeHead(204).end();
        });
      });
    },
  };
}

// Builds a folder (dist/) that the iOS app serves from homedt://twin/. Everything is local: models
// and env come from public/, the KTX2 transcoder is emitted by Vite from three's KTX2Loader
// (new URL(..., import.meta.url)), and the meshopt decoder is bundled into the JS.
export default defineConfig({
  base: './',
  plugins: [perfLog()],
  server: { fs: { allow: ['..'] }, host: true },
  // three's KTX2Loader finds its basis transcoder next to itself (import.meta.url); pre-bundling would
  // move it into .vite/deps and the dev server would answer with index.html.
  optimizeDeps: { exclude: ['three'] },
  build: { target: 'es2022', chunkSizeWarningLimit: 2000, assetsInlineLimit: 0 },
});
