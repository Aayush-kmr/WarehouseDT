// Renders the Round 2 shots at 1206 x 2622 (402 x 874 at 3x, peek insets unless noted) into
// shots/<name>.png and writes shots/stats.json (draw calls, triangles, folder bytes, shownMs, framing).
// Usage: npm run shots [-- <name> ...] (filters; default all). Needs a build in dist/ (npm run build).
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { DIST, INSETS, PHONE, SHOTS_DIR, folderBytes, launch, openTwin, serveDist, stage } from './lib.mjs';

const state = (entity_id, s, attributes = {}) => ({ call: 'send', args: [{ type: 'state', state: { entity_id, state: s, attributes } }] });
const msg = (m) => ({ call: 'send', args: [m] });
const co = (ppm) => state('sensor.kidde_co_level', String(ppm), { unit_of_measurement: 'ppm' });
const select = (id) => msg({ type: 'select', deviceId: id });
const PARTY = [255, 61, 166];
const MOVIE = [74, 91, 255];

/** Every shot the brief asks for. */
export const SHOTS = {
  'tab-devices': {},
  'tab-glow': { tab: 'glow' },
  'tab-moods': { tab: 'moods', actions: [{ t: 0, call: 'mood', args: ['party', PARTY] }], at: 4.5 },
  'tab-climate': { tab: 'climate', state: 'heating', at: 0.5 },
  'inset-half': { insets: 'half' },
  'inset-full': { insets: 'full' },
  'preset-overview': {},
  'preset-man_cave': { preset: 'man_cave' },
  'preset-garage': { preset: 'garage' },
  'preset-parking': { preset: 'parking' },
  'preset-top': { preset: 'top' },
  'select-strip': { actions: [{ t: 0, ...select('tv_stand_strip') }], at: 1.2 },
  'select-light': { actions: [{ t: 0, ...select('man_cave_light') }], at: 1.2 },
  'select-garage': { actions: [{ t: 0, ...select('garage_door') }], at: 1.2 },
  'select-tv': { actions: [{ t: 0, ...select('tv') }], at: 1.2 },
  'select-thermostat': { state: 'heating', actions: [{ t: 0, ...select('thermostat') }], at: 1.2 },
  'select-camera': { actions: [{ t: 0, ...select('garage_camera') }], at: 1.2 },
  'cars-lights-off': { preset: 'parking' },
  // Mid welcome blink: the garage starts opening at 0, the first blink peaks around 0.15 s.
  'cars-welcome-blink': { preset: 'parking', actions: [{ t: 0, ...state('cover.garage_door', 'opening', { current_position: 20 }) }], at: 0.16 },
  'co-warn': { actions: [{ t: 0, ...co(12) }], at: 3.65 },
  'co-danger': { actions: [{ t: 0, ...co(45) }], at: 3.65 },
  offline: { actions: [{ t: 0, ...msg({ type: 'status', online: false }) }], at: 1 },
  'mood-party-mid': { tab: 'moods', actions: [{ t: 0, call: 'mood', args: ['party', PARTY] }], at: 0.6 },
  'mood-movie-mid': { tab: 'moods', actions: [{ t: 0, call: 'mood', args: ['movie', MOVIE] }], at: 0.6 },
  'reduce-motion-climate': { tab: 'climate', state: 'heating', reduce: true, at: 0.5 },
};

const isMain = process.argv[1]?.endsWith('shots.mjs');
if (isMain) {
  const filters = process.argv.slice(2);
  const names = Object.keys(SHOTS).filter((n) => !filters.length || filters.includes(n));
  if (!existsSync(DIST)) {
    console.error('dist/ missing: run npm run build first');
    process.exit(1);
  }
  mkdirSync(SHOTS_DIR, { recursive: true });

  const server = await serveDist();
  const browser = await launch();
  const { page, errors } = await openTwin(browser, server.url);
  const gpu = await page.evaluate(() => {
    const gl = document.querySelector('canvas').getContext('webgl2');
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
  });
  console.log(`GPU: ${gpu}`);

  const shots = [];
  for (const name of names) {
    const t0 = Date.now();
    await stage(page, SHOTS[name]);
    await page.screenshot({ path: join(SHOTS_DIR, `${name}.png`) });
    const ms = Date.now() - t0;
    const s = await page.evaluate(() => window.__twin.debug.stats());
    shots.push({ name, renderMs: ms, drawCalls: s.calls, triangles: s.triangles });
    console.log(`${name}.png  ${ms} ms  ${s.calls} calls  ${s.triangles} tris`);
  }

  if (filters.length === 0) {
    // Framing at each detent (overview).
    const framing = {};
    for (const detent of Object.keys(INSETS)) {
      await stage(page, { insets: detent });
      framing[detent] = await page.evaluate(() => window.__twin.debug.frameFit());
    }
    // Idle budget frame: Devices tab, overview, peek.
    await stage(page, {});
    const idle = await page.evaluate(() => window.__twin.debug.stats());
    const shownMs = await measureShown(browser, server.url);
    const dist = folderBytes(DIST);
    const result = {
      date: new Date().toISOString(),
      gpu,
      resolution: `${PHONE.width * PHONE.deviceScaleFactor}x${PHONE.height * PHONE.deviceScaleFactor}`,
      overviewIdle: { drawCalls: idle.calls, triangles: idle.triangles, textures: idle.textures, geometries: idle.geometries, programs: idle.programs },
      maxDrawCalls: Math.max(...shots.map((s) => s.drawCalls)),
      maxTriangles: Math.max(...shots.map((s) => s.triangles)),
      distBytes: dist.bytes,
      distGzipBytes: dist.gzip,
      shownMs,
      framing,
      shots,
      errors,
    };
    writeFileSync(join(SHOTS_DIR, 'stats.json'), JSON.stringify(result, null, 2) + '\n');
    const { shots: _s, ...summary } = result;
    console.log(JSON.stringify(summary, null, 2));
  } else if (errors.length) console.log('page errors:', errors);

  await browser.close();
  await server.close();
}

/**
 * Time to the `shown` message in fresh page loads, as the app sees it (native bridge, no shots mode,
 * phone viewport at 3x). Median of three cold-ish loads (new browser context each time).
 */
export async function measureShown(browser, url, runs = 3) {
  const samples = [];
  for (let i = 0; i < runs; i++) {
    const { page, ctx } = await openTwin(browser, url, PHONE, { query: '', native: true });
    const ms = await page.waitForFunction(() => window.__out.find((m) => m.type === 'shown')?.ms, null, { timeout: 30000 }).then((h) => h.jsonValue());
    samples.push(ms);
    await ctx.close();
  }
  samples.sort((a, b) => a - b);
  return { median: samples[Math.floor(samples.length / 2)], samples };
}

