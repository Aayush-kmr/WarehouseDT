// Records deterministic 4-6 s WebM clips into shots/motion/<clip>.webm.
// Usage: npm run record [-- <clip> ...]   (default: all clips). Needs a build in dist/.
// Frames are stepped on the twin's frozen clock (1/30 s each) and encoded in the page with
// WebCodecs (VP9) + webm-muxer, so clips are smooth and identical run to run, whatever the GPU speed.
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { DIST, ROOT, SHOTS_DIR, launch, openTwin, serveDist } from './lib.mjs';

const MUXER = join(ROOT, 'node_modules/webm-muxer/build/webm-muxer.js');
const FPS = 30;
const VIEW = { width: 393, height: 852, deviceScaleFactor: 2 };

const garage = (state, position) => ({
  call: 'send',
  args: [{ type: 'state', state: { entity_id: 'cover.garage_door', state, attributes: { current_position: position } } }],
});
const entity = (entity_id, state, attributes = {}) => ({ call: 'send', args: [{ type: 'state', state: { entity_id, state, attributes } }] });

// Each clip: starting state and camera, then timed actions (debug hook name + args).
const CLIPS = {
  garage: {
    seconds: 6,
    state: 'idle',
    camera: 'garage',
    actions: [{ t: 0.3, ...garage('opening', 100) }],
  },
  welcome_blink: {
    seconds: 4,
    state: 'idle',
    camera: 'parking',
    actions: [{ t: 0.4, ...garage('opening', 100) }],
  },
  hazard: {
    seconds: 6,
    state: 'idle',
    camera: 'parking',
    actions: [
      { t: 0.3, ...entity('sensor.kidde_co_level', '12', { unit_of_measurement: 'ppm' }) },
      { t: 2.6, ...entity('sensor.kidde_co_level', '45', { unit_of_measurement: 'ppm' }) },
    ],
  },
  light_change: {
    seconds: 5,
    state: 'idle',
    camera: 'man_cave',
    actions: [
      { t: 0.4, ...entity('light.man_cave', 'on', { brightness: 230, rgb_color: [255, 40, 160] }) },
      { t: 0.4, ...entity('light.parking_left', 'on', { brightness: 200, rgb_color: [60, 120, 255] }) },
      { t: 2.0, ...entity('light.man_cave', 'off') },
      { t: 3.2, ...entity('light.man_cave', 'on', { brightness: 210, color_temp_kelvin: 2700 }) },
      { t: 3.2, ...entity('light.parking_left', 'on', { brightness: 200, color_temp_kelvin: 3800 }) },
    ],
  },
  strip_effect: {
    seconds: 6,
    state: 'idle',
    camera: 'man_cave',
    focus: 'tv_stand_strip',
    actions: [
      { t: 0.2, ...entity('light.tv_stand_strip', 'on', { brightness: 255, rgb_color: [255, 255, 255], effect: 'Rainbow' }) },
      { t: 2.2, ...entity('light.tv_stand_strip', 'on', { brightness: 255, rgb_color: [255, 60, 200], effect: 'Pulse' }) },
      { t: 4.0, ...entity('light.tv_stand_strip', 'on', { brightness: 255, rgb_color: [80, 160, 255], effect: 'Chase' }) },
    ],
  },
  mood_wave: {
    seconds: 4,
    state: 'idle',
    camera: 'overview',
    actions: [{ t: 0.3, call: 'mood', args: [[255, 110, 40]] }],
  },
  fly_to: {
    seconds: 5,
    state: 'idle',
    camera: 'overview',
    actions: [
      { t: 0.3, call: 'focus', args: ['thermostat'] },
      { t: 2.6, call: 'focus', args: ['tv'] },
    ],
  },
  tv_on: {
    seconds: 5,
    state: 'idle',
    camera: 'man_cave',
    focus: 'tv',
    actions: [
      { t: 0.4, ...entity('media_player.samsung_tv', 'on') },
      { t: 0.4, ...entity('media_player.soundbar', 'on', { volume_level: 0.7 }) },
    ],
  },
  wall_fade: {
    seconds: 5,
    state: 'idle',
    camera: 'overview',
    actions: [
      { t: 0.3, call: 'send', args: [{ type: 'camera', preset: 'garage' }] },
      { t: 2.8, call: 'send', args: [{ type: 'camera', preset: 'overview' }] },
    ],
  },
  idle_drift: {
    seconds: 5,
    state: 'night',
    camera: 'overview',
    actions: [{ t: 0, call: 'forceIdle', args: [] }],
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
  const b64 = await page.evaluate(
    async ({ clip, fps }) => {
      const d = window.__twin.debug;
      d.pause();
      d.setTime(0);
      d.setState(clip.state);
      if (clip.camera) d.camera(clip.camera, true);
      if (clip.focus) d.focus(clip.focus, true);
      d.select(clip.focus ?? null);
      d.render();
      d.setTime(10); // let the starting state settle
      d.render();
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
  const file = join(out, `${name}.webm`);
  writeFileSync(file, Buffer.from(b64, 'base64'));
  console.log(`${name}.webm  ${clip.seconds}s  ${(Buffer.byteLength(b64, 'base64') / 1e6).toFixed(2)} MB  ${Date.now() - t0} ms`);
}
if (errors.length) console.log('page errors:', errors);

await browser.close();
await server.close();
