// Renders every shot at 1206 x 2622 (402 x 874 at 3x, peek insets unless noted) into
// shots/<name>.png and writes shots/stats.json (draw calls, triangles, folder bytes, shownMs, framing).
// Usage: npm run shots [-- <name> ...] (filters; default all). Needs a build in dist/ (npm run build).
// TIER=phone renders the phone quality tier at its own pixel ratio (upscaled to 1206 x 2622 like on the device) into
// shots/phone/, with its own stats.json.
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DIST, INSETS, PHONE, SHOTS_DIR, folderBytes, launch, openTwin, serveDist, stage } from './lib.mjs';

const state = (entity_id, s, attributes = {}) => ({ call: 'send', args: [{ type: 'state', state: { entity_id, state: s, attributes } }] });
const msg = (m) => ({ call: 'send', args: [m] });
const co = (ppm) => state('sensor.mancave_carbon_co_ppm', String(ppm), { unit_of_measurement: 'ppm' });
const select = (id) => msg({ type: 'select', deviceId: id });
const PARTY = [255, 61, 166];
const MOVIE = [74, 91, 255];

/** People (design 11): presence and overrides, then everyone settled at their plan. */
const people = (list, extra = []) => [
  ...extra,
  { t: 0, call: 'presence', args: [list] },
  { t: 0.05, call: 'settlePeople' },
];
const here = (id, override = null) => ({ id, present: true, override });
const frame = (id, az, el, size) => ({ t: 0.1, call: 'framePerson', args: [id, az, el, size] });
const ps5 = (s) => state('media_player.ps5', s, s === 'off' ? {} : { media_title: 'Gran Turismo 7' });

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
  // Bridge 1.3 (design 9).
  'tab-camera-devices': { tab: 'devices', tabCamera: true },
  'tab-camera-glow': { tab: 'glow', tabCamera: true },
  'tab-camera-moods': { tab: 'moods', tabCamera: true, actions: [{ t: 0, call: 'mood', args: ['party', PARTY] }], at: 4.5 },
  'tab-camera-climate': { tab: 'climate', tabCamera: true, state: 'heating', at: 0.5 },
  'egg-party-peak': { preset: 'man_cave', actions: [{ t: 0, call: 'egg', args: ['party'] }], at: 3.2 },
  'egg-diorama-float': { actions: [{ t: 0, call: 'egg', args: ['diorama'] }, { t: 0, call: 'tilt', args: [0.22, -0.28] }], at: 2.6 },
  'preview-garage-15': { preset: 'garage', actions: [{ t: 0, ...msg({ type: 'preview', deviceId: 'garage_door', attributes: { current_position: 15 } }) }], at: 1 },
  // Round 6 layout (design 11.6): the cabinets and desk behind the Lamborghini, the BMWs a meter back.
  'layout-cabinets': { frame: { box: [10.4, 0, 12.8, 12, 1.4, 18], az: 250, el: 38 } },
  'layout-bmws': { frame: { box: [2.2, 0, 0, 5.2, 1.6, 13], az: 150, el: 30 } },
  // Round 6 people (design 11): activities, together, away, party.
  'people-aayush-coding': { actions: [...people([here('aayush', 'coding')]), frame('aayush', 245, 28, 2.6)], at: 2 },
  'people-sid-under-car': {
    actions: [{ t: 0, call: 'pinVariant', args: ['sid', 'creeper'] }, ...people([here('sid', 'fixing_car')]), frame('sid', 270, 26, 2.2)],
    at: 2,
  },
  'people-both-couch': { actions: [...people([here('aayush', 'chilling'), here('sid', 'chilling')]), frame('both', 245, 30, 1.6)], at: 2 },
  'people-both-gaming': { actions: [{ t: 0, ...ps5('playing') }, ...people([here('aayush'), here('sid')]), frame('both', 245, 30, 1.6)], at: 2 },
  'people-away-faded': { actions: [{ t: 0.1, call: 'framePerson', args: ['both', 235, 42, 1.2] }], at: 0.5 },
  'people-party-dance': {
    tab: 'moods',
    actions: [{ t: 0, call: 'mood', args: ['party', PARTY] }, ...people([here('aayush'), here('sid')]), frame('both', 235, 34, 1.4)],
    at: 2.2,
  },
  // Round 6 look test (step 2, toy brick figures): each avatar alone in the warehouse light, idle, a head close-up,
  // and both together.
  ...Object.fromEntries(
    ['aayush', 'sid'].flatMap((id) =>
      [['front', 0], ['three-quarter', 35], ['head', 25, true]].map(([view, az, close]) => [
        `people/${id}-${view}`,
        { actions: [{ t: 0, call: 'avatarTurn', args: [id, az, !!close] }], at: 1.4 },
      ]),
    ),
  ),
  'people/both-front': { actions: [{ t: 0, call: 'avatarTurn', args: ['both', 0, false] }], at: 1.4 },
  'people/both-three-quarter': { actions: [{ t: 0, call: 'avatarTurn', args: ['both', 30, false] }], at: 1.4 },
};

/** Shots whose stats are the party egg's budget frame (stats.json > party). */
export const PARTY_SHOTS = ['egg-party-peak'];

const TIER = process.env.TIER === 'phone' ? 'phone' : 'full';
const OUT_DIR = TIER === 'phone' ? join(SHOTS_DIR, 'phone') : SHOTS_DIR;

const isMain = process.argv[1]?.endsWith('shots.mjs');
if (isMain) {
  const filters = process.argv.slice(2);
  const names = Object.keys(SHOTS).filter((n) => !filters.length || filters.includes(n));
  if (!existsSync(DIST)) {
    console.error('dist/ missing: run npm run build first');
    process.exit(1);
  }
  mkdirSync(OUT_DIR, { recursive: true });

  const server = await serveDist();
  const browser = await launch();
  const { page, ctx, errors } = await openTwin(browser, server.url, PHONE, { query: `shots&tier=${TIER}${process.env.Q ? `&${process.env.Q}` : ""}`, dpr: TIER === "phone" ? null : undefined });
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
    mkdirSync(dirname(join(OUT_DIR, `${name}.png`)), { recursive: true });
    await page.screenshot({ path: join(OUT_DIR, `${name}.png`) });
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
    const party = await partyStats(page);
    // Measure load time with the shots page closed, so its render loop doesn't compete for the GPU.
    await ctx.close();
    const shownMs = await measureShown(browser, server.url, 3, TIER);
    const dist = folderBytes(DIST);
    const result = {
      date: new Date().toISOString(),
      gpu,
      tier: TIER,
      dpr: idle.dpr,
      resolution: `${PHONE.width * PHONE.deviceScaleFactor}x${PHONE.height * PHONE.deviceScaleFactor}`,
      overviewIdle: { drawCalls: idle.calls, triangles: idle.triangles, textures: idle.textures, geometries: idle.geometries, programs: idle.programs },
      maxDrawCalls: Math.max(...shots.map((s) => s.drawCalls)),
      maxTriangles: Math.max(...shots.map((s) => s.triangles)),
      distBytes: dist.bytes,
      distGzipBytes: dist.gzip,
      shownMs,
      framing,
      party,
      shots,
      errors,
    };
    writeFileSync(join(OUT_DIR, 'stats.json'), JSON.stringify(result, null, 2) + '\n');
    const { shots: _s, ...summary } = result;
    console.log(JSON.stringify(summary, null, 2));
  } else if (errors.length) console.log('page errors:', errors);

  await browser.close();
  await server.close();
}

/**
 * Draw calls and triangles while the party egg runs (ball lowered, spots and chase at full), at the
 * overview and the man cave: the full frame, shadows, reflection, bloom and post included.
 */
async function partyStats(page) {
  const out = {};
  for (const preset of ['overview', 'man_cave']) {
    await stage(page, { preset, actions: [{ t: 0, call: 'egg', args: ['party'] }], at: 3.2 });
    const s = await page.evaluate(() => ({ stats: window.__twin.debug.stats(), eggs: window.__twin.debug.eggs() }));
    out[preset] = { drawCalls: s.stats.calls, triangles: s.stats.triangles, running: s.eggs.party };
  }
  out.maxDrawCalls = Math.max(...Object.values(out).map((x) => x.drawCalls));
  out.maxTriangles = Math.max(...Object.values(out).filter((x) => x.triangles).map((x) => x.triangles));
  return out;
}

/**
 * Time to the `shown` message in fresh page loads, as the app sees it (native bridge, no shots mode,
 * phone viewport at 3x). Median of three cold-ish loads (new browser context each time).
 */
export async function measureShown(browser, url, runs = 3, tier = 'full') {
  const samples = [];
  for (let i = 0; i < runs; i++) {
    const { page, ctx } = await openTwin(browser, url, PHONE, { query: `tier=${tier}`, native: true, dpr: tier === 'phone' ? null : undefined });
    const ms = await page.waitForFunction(() => window.__out.find((m) => m.type === 'shown')?.ms, null, { timeout: 30000 }).then((h) => h.jsonValue());
    samples.push(ms);
    await ctx.close();
  }
  samples.sort((a, b) => a - b);
  return { median: samples[Math.floor(samples.length / 2)], samples };
}

