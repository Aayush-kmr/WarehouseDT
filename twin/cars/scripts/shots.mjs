// Render each car at 4 angles x lights off/on with headless Chrome, and record measured stats.
//
//   node scripts/shots.mjs [model ...]     default: the four layout cars
//   node scripts/shots.mjs --serve         just serve the viewer at http://localhost:5180/viewer/
//
// Writes twin/cars/shots/<model>__<angle>__<lights>.png and merges a "render" block per model into
// twin/cars/shots/stats.json (measured by three.js on the loaded .glb, independent of prep-car.mjs).
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { CARS } from './cars.config.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = join(ROOT, 'shots');
const ANGLES = ['front34', 'rear34', 'side', 'top'];
const LIGHTS = ['off', 'on'];
const LAYOUT_CARS = ['bmw_m5', 'bmw_x5', 'porsche_taycan', 'lamborghini_revuelto'];
const SIZE = { w: 1280, h: 800 };

const args = process.argv.slice(2);
const serveOnly = args.includes('--serve');
const models = args.filter((a) => !a.startsWith('--'));
const list = models.length ? models : LAYOUT_CARS;

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.glb': 'model/gltf-binary', '.wasm': 'application/wasm', '.json': 'application/json' };
const server = createServer((req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^(\.\.[/\\])+/, '');
  let file = join(ROOT, path);
  if (file.endsWith('/')) file += 'index.html';
  if (!file.startsWith(ROOT) || !existsSync(file) || statSync(file).isDirectory()) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
});
await new Promise((r) => server.listen(serveOnly ? 5180 : 0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
if (serveOnly) {
  console.log(`viewer: ${base}/viewer/?model=${list[0]}&orbit=1`);
} else {
  await run();
  server.close();
}

async function run() {
  mkdirSync(SHOTS, { recursive: true });
  const statsPath = join(SHOTS, 'stats.json');
  const stats = existsSync(statsPath) ? JSON.parse(readFileSync(statsPath, 'utf8')) : {};
  const browser = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: SIZE.w, height: SIZE.h } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  let failed = false;
  for (const id of list) {
    const glb = join(ROOT, `${id}.glb`);
    if (!existsSync(glb)) { console.warn(`[${id}] no ${id}.glb yet, run: node scripts/prep-car.mjs ${id}`); failed = true; continue; }
    let render;
    for (const angle of ANGLES) {
      for (const lights of LIGHTS) {
        errors.length = 0;
        await page.goto(`${base}/viewer/?model=${id}&angle=${angle}&lights=${lights}&w=${SIZE.w}&h=${SIZE.h}`);
        await page.waitForFunction(() => window.__ready === true || document.title === 'error', null, { timeout: 120_000 })
          .catch(() => errors.push('timeout'));
        if (errors.length) { console.error(`[${id}] ${angle}/${lights}:`, errors.join(' | ')); failed = true; continue; }
        const file = join(SHOTS, `${id}__${angle}__${lights}.png`);
        await page.locator('canvas').screenshot({ path: file });
        render ??= await page.evaluate(() => window.__stats);
      }
    }
    if (!render) continue;
    const spec = CARS[id]?.spec ?? {};
    const pct = (a, b) => (b ? +(((a - b) / b) * 100).toFixed(2) : null);
    stats[id] = {
      ...(stats[id] ?? {}),
      bytes: statSync(glb).size,
      render: { ...render, deltaPct: { length: pct(render.length, spec.length) } },
    };
    console.log(`[${id}] ${render.triangles} tris, ${(statSync(glb).size / 1048576).toFixed(2)} MB, L ${render.length} W ${render.width} H ${render.height}, materials ${render.materials.join(' ')} (${render.gl})`);
  }
  await browser.close();
  const sorted = Object.fromEntries(Object.keys(stats).sort().map((k) => [k, stats[k]]));
  writeFileSync(statsPath, JSON.stringify(sorted, null, 2) + '\n');
  if (failed) process.exitCode = 1;
}
