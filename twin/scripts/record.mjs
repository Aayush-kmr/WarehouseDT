// Records deterministic WebM clips into shots/motion/<clip>.webm (402 x 874 at 2x, peek insets unless
// noted). Usage: npm run record [-- <clip> ...] (default: all). Needs a build in dist/.
// Frames are stepped on the twin's frozen clock (1/30 s each) and encoded in the page with WebCodecs
// (VP9) + webm-muxer, so clips are smooth and identical run to run, whatever the GPU speed.
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { DIST, ROOT, SHOTS_DIR, launch, openTwin, serveDist, stage } from './lib.mjs';

const MUXER = join(ROOT, 'node_modules/webm-muxer/build/webm-muxer.js');
const FPS = 30;
const VIEW = { width: 402, height: 874, deviceScaleFactor: 2 };

const msg = (m) => ({ call: 'send', args: [m] });
const state = (entity_id, s, attributes = {}) => msg({ type: 'state', state: { entity_id, state: s, attributes } });
const garage = (s, position) => state('cover.garage_door', s, { current_position: position });
const co = (ppm) => state('sensor.kidde_co_level', String(ppm), { unit_of_measurement: 'ppm' });
const strip = (rgb) => state('light.tv_stand_strip', 'on', { brightness: 230, rgb_color: rgb, effect: 'None' });
const viewport = ([top, bottom]) => msg({ type: 'viewport', insetTop: top, insetBottom: bottom });

/** Each clip: a staged start (as in shots) and timed actions on the twin clock. */
const CLIPS = {
  'tab-switch-all': {
    seconds: 6.6,
    start: { state: 'heating', actions: [{ t: 0, call: 'mood', args: ['party', [255, 61, 166]] }], at: 2 },
    actions: [
      { t: 0.5, ...msg({ type: 'tab', tab: 'glow' }) },
      { t: 2.0, ...msg({ type: 'tab', tab: 'moods' }) },
      { t: 3.5, ...msg({ type: 'tab', tab: 'climate' }) },
      { t: 5.0, ...msg({ type: 'tab', tab: 'devices' }) },
    ],
  },
  'inset-reframe': {
    seconds: 5,
    start: {},
    actions: [
      { t: 0.4, ...viewport([62, 539]) },
      { t: 2.0, ...viewport([62, 768]) },
      { t: 3.6, ...viewport([62, 266]) },
    ],
  },
  'fly-to-and-back': {
    seconds: 4.4,
    start: {},
    actions: [
      { t: 0.3, ...msg({ type: 'select', deviceId: 'tv' }) },
      { t: 2.6, ...msg({ type: 'select', deviceId: null }) },
    ],
  },
  'garage-open-welcome': {
    seconds: 6.5,
    start: { preset: 'garage' },
    actions: [
      { t: 0.4, ...garage('opening', 20) },
      { t: 1.4, ...garage('opening', 40) },
      { t: 2.4, ...garage('opening', 60) },
      { t: 3.4, ...garage('opening', 80) },
      { t: 4.4, ...garage('open', 100) },
    ],
  },
  'co-hazard': {
    seconds: 6,
    start: { preset: 'parking' },
    actions: [
      { t: 0.3, ...co(12) },
      { t: 3.0, ...co(45) },
    ],
  },
  'mood-wave-party': {
    seconds: 3,
    start: { tab: 'moods' },
    actions: [{ t: 0.3, call: 'mood', args: ['party', [255, 61, 166]] }],
  },
  'offline-transition': {
    seconds: 4,
    start: {},
    actions: [
      { t: 0.4, ...msg({ type: 'status', online: false }) },
      { t: 2.4, ...msg({ type: 'status', online: true }) },
    ],
  },
  'glow-strip-sweep': {
    seconds: 5,
    start: { tab: 'glow', actions: [{ t: 0, call: 'focus', args: ['tv_stand_strip'] }], at: 1.2 },
    actions: [
      { t: 0.4, ...strip([255, 60, 160]) },
      { t: 2.0, ...strip([60, 140, 255]) },
      { t: 3.6, ...strip([255, 170, 60]) },
    ],
  },
};

const wanted = process.argv.slice(2);
for (const w of wanted) if (!CLIPS[w]) throw new Error(`unknown clip ${w}; clips: ${Object.keys(CLIPS).join(', ')}`);
if (!existsSync(DIST)) throw new Error('dist/ missing: run npm run build first');
const out = join(SHOTS_DIR, 'motion');
mkdirSync(out, { recursive: true });

const server = await serveDist();
const browser = await launch();
const { page, errors } = await openTwin(browser, server.url, VIEW);
await page.addScriptTag({ path: MUXER });

for (const name of wanted.length ? wanted : Object.keys(CLIPS)) {
  const clip = CLIPS[name];
  const t0 = Date.now();
  await stage(page, clip.start);
  const b64 = await page.evaluate(
    async ({ clip, fps }) => {
      const d = window.__twin.debug;
      const canvas = document.querySelector('canvas');
      const { width, height } = canvas;
      const target = new WebMMuxer.ArrayBufferTarget();
      const muxer = new WebMMuxer.Muxer({ target, video: { codec: 'V_VP9', width, height, frameRate: fps } });
      const encoder = new VideoEncoder({ output: (chunk, meta) => muxer.addVideoChunk(chunk, meta), error: (e) => { throw e; } });
      encoder.configure({ codec: 'vp09.00.10.08', width, height, bitrate: 3e6, framerate: fps });
      const pending = [...clip.actions].sort((a, b) => a.t - b.t);
      const frames = Math.round(clip.seconds * fps);
      for (let f = 0; f < frames; f++) {
        const t = f / fps;
        while (pending.length && pending[0].t <= t + 1e-6) {
          const a = pending.shift();
          d[a.call](...a.args);
        }
        if (f === 0) d.render();
        else d.step(1 / fps);
        const frame = new VideoFrame(canvas, { timestamp: Math.round((f * 1e6) / fps), duration: Math.round(1e6 / fps) });
        encoder.encode(frame, { keyFrame: f % 60 === 0 });
        frame.close();
        if (encoder.encodeQueueSize > 8) await new Promise((r) => setTimeout(r, 0));
      }
      await encoder.flush();
      muxer.finalize();
      const bytes = new Uint8Array(target.buffer);
      let s = '';
      for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return btoa(s);
    },
    { clip, fps: FPS },
  );
  writeFileSync(join(out, `${name}.webm`), Buffer.from(b64, 'base64'));
  console.log(`${name}.webm  ${clip.seconds}s  ${(Buffer.byteLength(b64, 'base64') / 1e6).toFixed(2)} MB  ${Date.now() - t0} ms`);
}
if (errors.length) console.log('page errors:', errors);

await browser.close();
await server.close();
