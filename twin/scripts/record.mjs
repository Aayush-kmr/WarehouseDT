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
const co = (ppm) => state('sensor.mancave_carbon_co_ppm', String(ppm), { unit_of_measurement: 'ppm' });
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

// --- Bridge 1.3 clips (design 9) -------------------------------------------------------------------
const frameTimes = (t0, t1) => {
  const out = [];
  for (let f = Math.ceil(t0 * FPS - 1e-6); f <= Math.floor(t1 * FPS + 1e-6); f++) out.push(f / FPS);
  return out;
};
const ease = (k) => 0.5 - 0.5 * Math.cos(Math.PI * Math.min(1, Math.max(0, k)));
/** One message per frame from t0 to t1, built from the progress k (0..1). */
const track = (t0, t1, make) => frameTimes(t0, t1).map((t) => ({ t, ...make((t - t0) / (t1 - t0), t) }));
const call = (t, name, ...args) => ({ t, call: name, args });
const touchAt = (t, phase, id, x, y) => call(t, 'touch', phase, id, x, y);
const sheet = (bottom, interactive) => viewport2(62, bottom, interactive);
function viewport2(top, bottom, interactive) {
  return msg({ type: 'viewport', insetTop: top, insetBottom: Math.round(bottom * 10) / 10, interactive });
}
const preview = (deviceId, attributes) => msg({ type: 'preview', deviceId, attributes });
const clearPreview = (deviceId) => msg({ type: 'preview', deviceId, clear: true });
const hueRgb = (h) => {
  const f = (n) => {
    const k = (n + h / 30) % 12;
    return Math.round(255 * (0.5 - 0.5 * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return [f(0), f(8), f(4)];
};
/** A one-finger drag with the finger easing from a to b (ends moving, so it flings). */
const drag = (t0, t1, a, b) => [
  touchAt(t0, 'down', 1, ...a),
  ...track(t0 + 1 / FPS, t1, (k) => ({ call: 'touch', args: ['move', 1, a[0] + (b[0] - a[0]) * k * k, a[1] + (b[1] - a[1]) * k * k] })),
  touchAt(t1 + 0.5 / FPS, 'up', 1, ...b),
];
/** Two fingers around (cx, cy): radius r0 -> r1 and angle a0 -> a1 (radians). */
const twoFinger = (t0, t1, cx, cy, r0, r1, a0, a1, hold = 0) => {
  const at = (k) => {
    const r = r0 + (r1 - r0) * ease(k);
    const a = a0 + (a1 - a0) * ease(k);
    return [
      [cx - r * Math.cos(a), cy - r * Math.sin(a)],
      [cx + r * Math.cos(a), cy + r * Math.sin(a)],
    ];
  };
  const [p, q] = at(0);
  const out = [touchAt(t0, 'down', 1, ...p), touchAt(t0, 'down', 2, ...q)];
  for (const t of frameTimes(t0 + 1 / FPS, t1)) {
    const [pp, qq] = at((t - t0) / (t1 - t0));
    out.push(call(t, 'touch', 'move', 1, ...pp), call(t, 'touch', 'move', 2, ...qq));
  }
  out.push(touchAt(t1 + hold, 'up', 1, 0, 0), touchAt(t1 + hold, 'up', 2, 0, 0));
  return out;
};

Object.assign(CLIPS, {
  'sheet-drag-zoom': {
    seconds: 7.5,
    start: {},
    actions: [
      // Peek to full with insets every frame, release (the twin settles on the sheet spring), then back.
      ...track(0.3, 1.2, (k) => sheet(266 + (768 - 266) * ease(k), true)),
      { t: 1.25, ...sheet(768, false) },
      ...track(2.3, 3.2, (k) => sheet(768 - (768 - 266) * ease(k), true)),
      { t: 3.25, ...sheet(266, false) },
      // Pull below peek (the sheet rubber-bands at 0.35x): the model zooms in up to 1.15x, then settles.
      ...track(4.1, 5.0, (k) => sheet(266 - 110 * ease(k), true)),
      ...track(5.0, 5.6, () => sheet(156, true)),
      { t: 5.65, ...sheet(266, false) },
    ],
  },
  gestures: {
    seconds: 13,
    start: {},
    actions: [
      // One finger pans across the floor, with a fling: momentum carries it on for about 0.6 s.
      ...drag(0.3, 0.9, [260, 360], [170, 320]),
      // The same finger in orbit mode turns and tilts (20 to 70 degrees), rubber band at the top, springs back.
      { t: 1.8, ...msg({ type: 'dragMode', mode: 'orbit' }) },
      ...drag(2.0, 2.8, [150, 280], [250, 470]),
      { t: 3.6, ...msg({ type: 'dragMode', mode: 'pan' }) },
      // Pinch in to the 2.5 m limit and past it, toward the point between the fingers: rubber band, rigid haptic.
      ...twoFinger(3.8, 5.0, 201, 330, 40, 330, 0.3, 0.3, 0.25),
      // Pinch back out, then a two-finger twist of 120 degrees with momentum.
      ...twoFinger(5.9, 6.8, 201, 330, 300, 80, 0.3, 0.3),
      ...twoFinger(7.4, 8.4, 201, 330, 110, 110, 0, (2 * Math.PI) / 3),
      // Double tap on the man cave frames it; double tap on empty floor goes back to the tab default.
      call(9.6, 'tapLayout', 9.6, 0, 2.4, 2),
      call(11.3, 'tapLayout', 6.6, 0, 12.5, 2),
    ],
  },
  'tab-cameras': {
    seconds: 7.4,
    start: { state: 'heating', actions: [{ t: 0, call: 'mood', args: ['party', [255, 61, 166]] }], at: 2 },
    actions: [
      { t: 0.4, ...msg({ type: 'tab', tab: 'glow' }) },
      { t: 2.0, ...msg({ type: 'tab', tab: 'moods' }) },
      { t: 3.9, ...msg({ type: 'tab', tab: 'climate' }) },
      { t: 5.6, ...msg({ type: 'tab', tab: 'devices' }) },
    ],
  },
  'preview-garage': {
    seconds: 7.5,
    start: { preset: 'garage' },
    actions: [
      // Slide the knob to 70% (door lifts up to 15% with daylight leaking under), release short: it
      // drops back with a small bounce.
      ...track(0.3, 1.4, (k) => preview('garage_door', { current_position: 15 * 0.7 * ease(k) })),
      { t: 2.0, ...clearPreview('garage_door') },
      // Again past the threshold and confirmed: the real position takes over from 15%.
      ...track(3.0, 3.9, (k) => preview('garage_door', { current_position: 15 * ease(k) })),
      { t: 4.4, ...garage('opening', 30) },
      { t: 5.4, ...garage('opening', 55) },
      { t: 6.4, ...garage('opening', 80) },
    ],
  },
  'preview-brightness-color': {
    // Each control is dragged with its card open, so the device is selected and framed, as in the app.
    seconds: 9.2,
    start: { actions: [{ t: 0, call: 'focus', args: ['man_cave_light'] }], at: 1.2 },
    actions: [
      // Brightness pill: the pendant follows the finger, then Home Assistant confirms.
      ...track(0.3, 1.7, (k) => preview('man_cave_light', { brightness: Math.round(190 - 170 * Math.sin(Math.PI * k) + 50 * k) })),
      { t: 1.9, ...state('light.man_cave', 'on', { brightness: 240, color_temp_kelvin: 2700 }) },
      // Color wheel: the strip follows the thumb, the sweep plays on release.
      call(2.2, 'focus', 'tv_stand_strip'),
      ...track(3.2, 4.6, (k) => preview('tv_stand_strip', { rgb_color: hueRgb(25 + 270 * ease(k)) })),
      { t: 4.8, ...state('light.tv_stand_strip', 'on', { brightness: 230, rgb_color: hueRgb(295), effect: 'None' }) },
      // Warmth slider: color temperature follows the thumb.
      call(5.7, 'focus', 'man_cave_light'),
      ...track(6.6, 8.0, (k) => preview('man_cave_light', { color_temp_kelvin: Math.round(2700 + 3500 * ease(k)) })),
      { t: 8.2, ...state('light.man_cave', 'on', { brightness: 240, color_temp_kelvin: 6200 }) },
    ],
  },
  'egg-car-rev': {
    seconds: 11,
    start: { preset: 'parking' },
    // Each car from its rear three-quarter: M5 and X5 double flash, the Taycan's blue light bar sweep
    // (silent, no exhaust), the Revuelto's flame. Then all four together from the parking preset.
    actions: [
      ...['car_1', 'car_2', 'car_3', 'car_4'].flatMap((id, i) => [call(i * 2.1, 'frameCar', id), call(i * 2.1 + 0.3, 'egg', 'car_rev', id)]),
      call(8.6, 'camera', 'parking', true),
      ...['car_1', 'car_2', 'car_3', 'car_4'].map((id) => call(8.9, 'egg', 'car_rev', id)),
    ],
  },
  'egg-comfy-couch': {
    seconds: 4,
    start: { preset: 'man_cave' },
    actions: [call(0.3, 'egg', 'comfy_couch')],
  },
  'egg-party': {
    seconds: 10.6,
    start: { preset: 'man_cave' },
    actions: [{ t: 0.3, ...msg({ type: 'shake' }) }],
  },
  'egg-diorama': {
    seconds: 9.5,
    start: {},
    actions: [
      // Pinch out past the overview and hold 0.5 s: the building lifts like a toy.
      ...twoFinger(0.3, 1.2, 201, 330, 170, 22, 0, 0, 0.9),
      // Tilt sweeps from the phone: it floats and tilts up to 8 degrees.
      ...track(2.6, 7.0, (k, t) => ({ call: 'send', args: [{ type: 'tilt', pitch: 0.4 * Math.sin(2 * Math.PI * (t - 2.6) / 2.2) * Math.sin(Math.PI * k), roll: 0.4 * Math.sin(2 * Math.PI * (t - 2.6) / 3.1) * Math.sin(Math.PI * k) }] })),
      // Tap anywhere: it drops back with a bounce.
      call(7.4, 'tapLayout', 6, 0, 9, 1),
    ],
  },
  'login-dolly': {
    seconds: 3.4,
    start: { login: true },
    actions: [{ t: 0.5, ...msg({ type: 'camera', preset: 'overview' }) }],
  },
  'reduce-motion-eggs': {
    seconds: 13,
    start: { preset: 'parking', reduce: true },
    actions: [
      // Car rev: lights flash only.
      call(0.3, 'egg', 'car_rev', 'car_1'),
      call(0.9, 'egg', 'car_rev', 'car_4'),
      // Comfy couch: string lights twinkle only.
      call(2.6, 'camera', 'man_cave', true),
      call(2.8, 'egg', 'comfy_couch'),
      // Party: the ball fades in and out, spots don't move.
      { t: 5.6, ...msg({ type: 'shake' }) },
      { t: 8.2, ...msg({ type: 'shake' }) },
      // Diorama: lifts without float or tilt (tilt is ignored).
      call(9.2, 'camera', 'overview', true),
      call(9.4, 'egg', 'diorama'),
      ...track(10.0, 11.5, (k) => ({ call: 'send', args: [{ type: 'tilt', pitch: 0.4 * Math.sin(2 * Math.PI * k), roll: 0.3 }] })),
      call(11.8, 'egg', 'diorama'),
    ],
  },
});

// --- People clips (design 11) ----------------------------------------------------------------------------
const presence = (t, list) => call(t, 'presence', list);
const here = (id, override = null) => ({ id, present: true, override });
const awayP = (id) => ({ id, present: false });
const ps5 = (s) => state('media_player.ps5', s, s === 'off' ? {} : { media_title: 'Gran Turismo 7' });
Object.assign(CLIPS, {
  // Aayush arrives: fades up at the garage door, waves, walks around the BMW to the couch, opens the laptop.
  'people-arrive': {
    seconds: 15,
    start: { frame: { box: [2.4, 0, 0, 12, 1.5, 5.6], az: 165, el: 42 }, at: 0.3 },
    actions: [presence(0.4, [here('aayush', 'coding'), awayP('sid')])],
  },
  // A sped-up hour with both here (the brain runs 60x): routines, a PS5 session, the garage greeting.
  'people-day': {
    seconds: 60,
    start: { frame: { box: [2.4, 0, 0, 12, 1.5, 5.6], az: 165, el: 42 }, actions: [presence(0, [here('aayush'), here('sid')]), call(0.05, 'settlePeople')], at: 0.2 },
    actions: [
      call(0, 'peopleTimeScale', 60),
      { t: 24, ...ps5('playing') },
      { t: 38, ...ps5('off') },
      { t: 46, ...garage('opening', 30) },
      { t: 49, ...garage('open', 100) },
      { t: 54, ...garage('closing', 50) },
      { t: 57, ...garage('closed', 0) },
    ],
  },
  // Sid leaves: walks to the door, waves, fades out, and rests faded at his desk.
  'people-leave': {
    seconds: 22,
    start: { frame: { box: [2.4, 0, 0, 12, 1.5, 5.6], az: 165, el: 42 }, actions: [presence(0, [here('aayush', 'coding'), here('sid', 'parts_bench')]), call(0.05, 'settlePeople')], at: 0.2 },
    actions: [presence(0.6, [here('aayush', 'coding'), awayP('sid')])],
  },
});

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
