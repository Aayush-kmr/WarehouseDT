// Renders every camera preset x state at 1179x2556 into shots/<preset>__<state>.png and writes
// shots/stats.json. Usage: npm run shots [-- <preset|state> ...] (filters; default all 20).
// Needs a build in dist/ (npm run build).
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { DIST, PHONE, PRESETS, SHOTS_DIR, STATES, STATE_TIME, folderBytes, launch, openTwin, serveDist, stage } from './lib.mjs';

const filters = process.argv.slice(2);
const pick = (list) => {
  const f = list.filter((x) => filters.includes(x));
  return f.length ? f : list;
};

if (!existsSync(DIST)) {
  console.error('dist/ missing: run npm run build first');
  process.exit(1);
}
mkdirSync(SHOTS_DIR, { recursive: true });

const server = await serveDist();
const browser = await launch();
const { page, errors } = await openTwin(browser, server.url);
const renderer = await page.evaluate(() => {
  const gl = document.querySelector('canvas').getContext('webgl2');
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
});
console.log(`GPU: ${renderer}`);

const shots = [];
let overviewIdle;
for (const state of pick(STATES)) {
  for (const preset of pick(PRESETS)) {
    const t0 = Date.now();
    await stage(page, state, preset, STATE_TIME[state]);
    const file = join(SHOTS_DIR, `${preset}__${state}.png`);
    await page.screenshot({ path: file });
    const ms = Date.now() - t0;
    const stats = await page.evaluate(() => window.__twin.debug.stats());
    shots.push({ preset, state, renderMs: ms, drawCalls: stats.calls, triangles: stats.triangles });
    if (preset === 'overview' && state === 'idle') overviewIdle = stats;
    console.log(`${preset}__${state}.png  ${ms} ms  ${stats.calls} calls  ${stats.triangles} tris`);
  }
}

// frameFits at three aspect ratios (overview preset).
const aspects = { '9:19.5': [393, 852], '3:4': [600, 800], '16:9': [1280, 720] };
const frameFits = {};
for (const [name, [w, h]] of Object.entries(aspects)) {
  await page.setViewportSize({ width: w, height: h });
  frameFits[name] = await page.evaluate(() => {
    const d = window.__twin.debug;
    d.camera('overview', true);
    d.render();
    return d.frameFits();
  });
}
await page.setViewportSize({ width: PHONE.width, height: PHONE.height });

const dist = folderBytes(DIST);
const result = {
  date: new Date().toISOString(),
  gpu: renderer,
  resolution: `${PHONE.width * PHONE.deviceScaleFactor}x${PHONE.height * PHONE.deviceScaleFactor}`,
  overviewIdle: overviewIdle && { drawCalls: overviewIdle.calls, triangles: overviewIdle.triangles, textures: overviewIdle.textures, geometries: overviewIdle.geometries, programs: overviewIdle.programs },
  maxTriangles: Math.max(...shots.map((s) => s.triangles)),
  distBytes: dist.bytes,
  distGzipBytes: dist.gzip,
  frameFits,
  shots,
  errors,
};
if (filters.length === 0) writeFileSync(join(SHOTS_DIR, 'stats.json'), JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify({ overviewIdle: result.overviewIdle, distBytes: dist.bytes, distGzipBytes: dist.gzip, frameFits, errors }, null, 2));

await browser.close();
await server.close();
