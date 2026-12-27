// npm run test (also part of npm run verify): bridge 1.5 tests in headless Chrome with a fake native
// message handler, so the twin behaves exactly as inside the app.
//   anchors:  three known devices projected independently (three.js camera rebuilt from raw camera state,
//             lens shift applied by hand) must match the `anchors` message within 2 pt
//   viewport: at peek, half and full the building's projected box sits inside the band with a 4% margin
//             and fills at least 80% of the limiting dimension (computed here, not by the twin)
//   messages: every 1.2 inbound message has its effect; unknown messages are ignored
//   gestures: pan, pinch, twist and tilt against floor points unprojected here (not by the twin), pan
//             bounds, the 2D view, and `dragMode` (1.5) with the orbit drag
//   round 3:  interactive viewport, pull below peek, tab cameras, play gestures (momentum, haptics,
//             cameraMoved, parallax within 6 pt), every egg's start, end and haptics, preview handover,
//             and no service intent ever leaving the twin during eggs and previews
// Writes shots/tests.json. Needs a build in dist/.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import * as THREE from 'three';
import { INSETS, ROOT, SHOTS_DIR, launch, openTwin, serveDist } from './lib.mjs';

const layout = JSON.parse(readFileSync(join(ROOT, '../contracts/layout.json'), 'utf8'));
const devices = JSON.parse(readFileSync(join(ROOT, '../contracts/devices.json'), 'utf8')).devices;
const VIEW = { width: 402, height: 874, deviceScaleFactor: 1 };
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? `  (${detail})` : ''}`);
};

/** Independent projection: rebuild the camera from its raw state; shift NDC y to the band center. */
function project(cam, world) {
  const c = new THREE.PerspectiveCamera(cam.fov, cam.aspect, cam.near, cam.far);
  c.position.fromArray(cam.position);
  c.quaternion.fromArray(cam.quaternion);
  c.updateMatrixWorld(true);
  const v = new THREE.Vector3(...world);
  const inFront = v.clone().applyMatrix4(c.matrixWorldInverse).z < 0;
  v.project(c);
  return { x: ((v.x + 1) / 2) * cam.width, y: ((1 - (v.y + cam.shiftY)) / 2) * cam.height, inFront };
}
const layoutToWorld = ([x, y, z]) => [x, y, -z];
/** Independent unprojection: the world floor point (y = 0) under a screen point. */
function floorUnder(cam, x, y) {
  const c = new THREE.PerspectiveCamera(cam.fov, cam.aspect, cam.near, cam.far);
  c.position.fromArray(cam.position);
  c.quaternion.fromArray(cam.quaternion);
  c.updateMatrixWorld(true);
  const p = new THREE.Vector3((x / cam.width) * 2 - 1, 1 - (y / cam.height) * 2 - cam.shiftY, 0.5).unproject(c);
  const dir = p.sub(c.position).normalize();
  return c.position.clone().addScaledVector(dir, -c.position.y / dir.y).toArray();
}
/** How far (pt) a world point is from a screen point. */
const offBy = (cam, world, x, y) => {
  const p = project(cam, world);
  return Math.hypot(p.x - x, p.y - y);
};

const server = await serveDist();
const browser = await launch();
const { page, errors } = await openTwin(browser, server.url, VIEW, { query: '', native: true });
const out = () => page.evaluate(() => window.__out);
const receive = (m) => page.evaluate((m) => window.homedt.receive(m), m);
const d = (fn, ...args) => page.evaluate(({ fn, args }) => window.__twin.debug[fn](...args), { fn, args });
const frames = (n = 3) => page.evaluate((n) => new Promise((r) => { let k = 0; const f = () => (++k >= n ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); }), n);
const step = (s) => page.evaluate((s) => { for (let i = 0; i < Math.round(s * 30); i++) window.__twin.debug.step(1 / 30); }, s);

// --- Handshake ---------------------------------------------------------------------------------------
await page.waitForFunction(() => window.__out.some((m) => m.type === 'ready'));
let msgs = await out();
check('ready is sent with version 1', msgs.find((m) => m.type === 'ready')?.version === 1);
await page.waitForFunction(() => window.__out.some((m) => m.type === 'shown'), null, { timeout: 20000 });
msgs = await out();
const shown = msgs.filter((m) => m.type === 'shown');
check('shown is sent once with ms since load', shown.length === 1 && shown[0].ms > 0, `${shown[0]?.ms} ms`);
check('no anchors before init', !msgs.some((m) => m.type === 'anchors'));

// init (as a JSON string, the other accepted form) with a couple of states.
const states = [
  { entity_id: 'light.man_cave', state: 'on', attributes: { brightness: 200, color_temp_kelvin: 2700 } },
  { entity_id: 'cover.garage_door', state: 'closed', attributes: { current_position: 0 } },
];
await receive(JSON.stringify({ type: 'init', states }));
await frames(4);
msgs = await out();
const firstAnchors = msgs.find((m) => m.type === 'anchors');
check('anchors are sent after init', !!firstAnchors);
check('anchors cover every device', firstAnchors && devices.every((x) => Array.isArray(firstAnchors.anchors[x.id])));
check('init states reach the store', (await d('entity', 'light.man_cave'))?.state === 'on');

// --- Anchors ---------------------------------------------------------------------------------------------
await d('pause');
await receive({ type: 'viewport', insetTop: INSETS.peek[0], insetBottom: INSETS.peek[1] });
await d('viewport', ...INSETS.peek, true);
await d('camera', 'overview', true);
await d('render');
await frames(4);
const cam = await d('cameraState');
msgs = await out();
const last = [...msgs].reverse().find((m) => m.type === 'anchors').anchors;
for (const id of ['tv_stand_strip', 'garage_door', 'thermostat']) {
  const dev = devices.find((x) => x.id === id);
  const p = project(cam, layoutToWorld([dev.position[0], dev.position[1] + 0.9, dev.position[2]]));
  const [ax, ay, vis] = last[id];
  const err = Math.hypot(p.x - ax, p.y - ay);
  const inBand = p.inFront && p.x >= 0 && p.x <= cam.width && p.y >= cam.band.top && p.y <= cam.height - cam.band.bottom;
  check(`anchor ${id} within 2 pt of an independent projection`, err <= 2 && vis === inBand, `off by ${err.toFixed(2)} pt, visible ${vis}`);
}
// Pins under the sheet are hidden: keep the peek framing (as after a pan) and raise the sheet to full.
await d('grab');
await d('viewport', ...INSETS.full, true);
await d('render');
const camFull = await d('cameraState');
const aFull = await d('anchors');
const rule = Object.values(aFull).every(([x, y, v]) => !v || (x >= 0 && x <= camFull.width && y >= camFull.band.top && y <= camFull.height - camFull.band.bottom));
const someHidden = Object.values(aFull).some(([, , v]) => !v);
check('anchors are hidden inside the inset bands', rule && someHidden, `${Object.values(aFull).filter(([, , v]) => !v).length} hidden at full`);

// --- Viewport framing -----------------------------------------------------------------------------------
const { width: W, length: L, height: H } = layout.building;
const corners = [];
for (const x of [-0.2, W + 0.2]) for (const y of [0, H + 0.14]) for (const z of [-0.2, L + 0.2]) corners.push(layoutToWorld([x, y, z]));
const framing = {};
for (const [detent, [top, bottom]] of Object.entries(INSETS)) {
  await d('viewport', top, bottom, true);
  await d('camera', 'overview', true);
  await d('render');
  const c = await d('cameraState');
  const pts = corners.map((w) => project(c, w));
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const bandH = c.height - top - bottom;
  const box = { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
  const mx = 0.04 * c.width - 0.5;
  const my = 0.04 * bandH - 0.5;
  const inside = box.x0 >= mx && box.x1 <= c.width - mx && box.y0 >= top + my && box.y1 <= c.height - bottom - my && pts.every((p) => p.inFront);
  const fill = Math.max((box.x1 - box.x0) / c.width, (box.y1 - box.y0) / bandH);
  framing[detent] = { inside, fill: Math.round(fill * 1000) / 1000, box };
  check(`viewport ${detent}: building inside the band with a 4% margin`, inside, JSON.stringify(Object.fromEntries(Object.entries(box).map(([k, v]) => [k, Math.round(v)]))));
  check(`viewport ${detent}: fills at least 80% of the limiting dimension`, fill >= 0.8, `${(fill * 100).toFixed(1)}%`);
}
// The reframe eases with the sheet spring: halfway through it is between the two framings.
await d('viewport', ...INSETS.peek, true);
await d('camera', 'overview', true);
await d('render');
const shiftPeek = (await d('cameraState')).shiftY;
await receive({ type: 'viewport', insetTop: INSETS.half[0], insetBottom: INSETS.half[1] });
await step(0.15);
const shiftMid = (await d('cameraState')).shiftY;
await step(1.5);
const shiftHalf = (await d('cameraState')).shiftY;
check('viewport change eases (spring) to the new band', shiftMid > Math.min(shiftPeek, shiftHalf) && shiftMid < Math.max(shiftPeek, shiftHalf), `shift ${shiftPeek.toFixed(3)} -> ${shiftMid.toFixed(3)} -> ${shiftHalf.toFixed(3)}`);

// --- Every 1.2 message -------------------------------------------------------------------------------------
const look = () => d('lookState');
await receive({ type: 'states', states: [{ entity_id: 'light.parking_left', state: 'on', attributes: { brightness: 120 } }] });
check('states: bulk update', (await d('entity', 'light.parking_left'))?.state === 'on');
await receive({ type: 'state', state: { entity_id: 'light.parking_left', state: 'off', attributes: {} } });
check('state: one entity', (await d('entity', 'light.parking_left'))?.state === 'off');
await receive({ type: 'tab', tab: 'glow' });
check('tab: glow', (await look()).tab === 'glow');
await receive({ type: 'tab', tab: 'climate' });
check('tab: climate', (await look()).tab === 'climate');
await receive({ type: 'camera', preset: 'top' });
await step(1.0);
let c2 = await d('cameraState');
check('camera: top is the 2D view (straight down, 1 degree lens)', c2.preset === 'top' && c2.fov < 2 && !c2.flying, `fov ${c2.fov.toFixed(2)}`);
await receive({ type: 'camera', preset: 'man_cave' });
await step(0.3);
check('camera: preset flight in progress', (await d('cameraState')).flying);
await step(0.8);
check('camera: preset reached', (await d('cameraState')).preset === 'man_cave');
await receive({ type: 'select', deviceId: 'tv' });
await step(1.0);
check('select: highlights and flies to the device', (await look()).selected === 'tv' && (await d('intent')) === 'device');
await receive({ type: 'select', deviceId: null });
await step(0.8);
check('select null: clears and returns to the previous framing', (await look()).selected === null && (await d('cameraState')).preset === 'man_cave');
await receive({ type: 'focus', deviceId: 'thermostat' });
await step(1.0);
check('focus: flies to the device', (await d('intent')) === 'device' && (await look()).selected === 'thermostat');
await receive({ type: 'mood', name: 'party', color: [255, 61, 166] });
await step(0.5);
check('mood: wave plays without errors', errors.length === 0);
await receive({ type: 'layer', security: false });
check('layer: security overlay off', (await look()).security === false);
await receive({ type: 'mode', mode: 'edit' });
await receive({ type: 'place', deviceId: 'tv' });
check('mode and place: edit mode', (await look()).mode === 'edit');
await receive({ type: 'mode', mode: 'view' });
await receive({ type: 'viewport', insetTop: 62, insetBottom: 539 });
const ins = (await look()).insets;
check('viewport: insets stored', ins.top === 62 && ins.bottom === 539);
await receive({ type: 'status', online: false });
await step(0.8);
const off = await look();
check('status offline: desaturates 40%', off.online === false && Math.abs(off.offlineDesat - 0.4) < 0.01, `desat ${off.offlineDesat}`);
await receive({ type: 'state', state: { entity_id: 'light.man_cave', state: 'off', attributes: {} } });
check('status offline: state stored but lights hold', (await d('entity', 'light.man_cave'))?.state === 'off');
await receive({ type: 'status', online: true });
await step(0.8);
check('status online: back to normal', (await look()).online === true && (await look()).offlineDesat < 0.01);
await receive({ type: 'prefs', reduceMotion: true });
check('prefs: reduce motion on', (await look()).reduceMotion === true);
await receive({ type: 'camera', preset: 'parking' });
await step(0.1);
c2 = await d('cameraState');
check('prefs: camera change is a cut (no flight) with reduce motion', !c2.flying && c2.preset === 'parking');
await receive({ type: 'prefs', reduceMotion: false });

// --- Gestures with the mouse (design 9.3): left drag follows dragMode, right drag does the other one ------
const W2 = layout.building.width / 2;
const L2 = layout.building.length / 2;
const mouseDrag = async (from, to, button = 'left') => {
  await page.mouse.move(...from);
  await page.mouse.down({ button });
  await page.mouse.move(...to, { steps: 6 });
  await page.mouse.up({ button });
  await d('render');
};
await d('viewport', ...INSETS.peek, true);
await d('camera', 'overview', true);
await d('render');
const v0 = await d('view');
const grabbed = floorUnder(await d('cameraState'), 200, 300);
await mouseDrag([200, 300], [260, 340]);
const vPan = await d('view');
const panOff = offBy(await d('cameraState'), grabbed, 260, 340);
check('drag pans by default: the floor point sticks to the pointer and nothing turns', (await d('intent')) === 'free' && panOff <= 3 && vPan.az === v0.az && vPan.el === v0.el, `off by ${panOff.toFixed(2)} pt`);
await d('camera', 'overview', true);
await d('render');
const c0 = await d('screenOf', W2, 1.5, L2);
await mouseDrag([200, 300], [260, 340], 'right');
const vRight = await d('view');
await d('camera', 'overview', true);
await d('render');
await page.keyboard.down('Shift');
await mouseDrag([200, 300], [260, 340]);
await page.keyboard.up('Shift');
const vShift = await d('view');
check('right drag and shift+drag do the other one (orbit)', [vRight, vShift].every((v) => Math.abs(v.az - v0.az) > 0.2 && Math.abs(v.el - v0.el) > 0.05));
await receive({ type: 'dragMode', mode: 'orbit' });
await d('camera', 'overview', true);
await d('render');
await mouseDrag([200, 300], [260, 340]);
const v1 = await d('view');
const c1 = await d('screenOf', W2, 1.5, L2);
const slide = Math.hypot(c1[0] - c0[0], c1[1] - c0[1]);
check('dragMode orbit: one-finger drag orbits (azimuth and elevation) and the building stays put on screen', (await d('intent')) === 'free' && Math.abs(v1.az - v0.az) > 0.2 && Math.abs(v1.el - v0.el) > 0.05 && slide < 12, `turned ${(((v1.az - v0.az) * 180) / Math.PI).toFixed(0)} degrees, center moved ${slide.toFixed(1)} pt`);
await receive({ type: 'dragMode', mode: 'spin' });
await receive({ type: 'dragMode' });
const keptMode = await d('dragMode');
await receive({ type: 'dragMode', mode: 'pan' });
check('dragMode: unknown values are ignored, pan comes back', keptMode === 'orbit' && (await d('dragMode')) === 'pan');
await d('camera', 'man_cave', true);
await d('render');
const atCursor = floorUnder(await d('cameraState'), 260, 380);
await page.mouse.move(260, 380);
const eqBefore = (await d('view')).equivalent;
await page.mouse.wheel(0, -400);
await d('render');
const wheelOff = offBy(await d('cameraState'), atCursor, 260, 380);
check('wheel zooms toward the cursor', (await d('view')).equivalent < eqBefore * 0.7 && wheelOff <= 4, `off by ${wheelOff.toFixed(2)} pt`);
for (let i = 0; i < 40; i++) await page.mouse.wheel(0, -400);
await d('render');
const vIn = await d('view');
for (let i = 0; i < 40; i++) await page.mouse.wheel(0, 600);
await d('render');
const vOut = await d('view');
check('zoom stops at 2.5 m in and the overview distance (or 40 m) out', Math.abs(vIn.equivalent - 2.5) < 0.05 && Math.abs(vOut.equivalent - vOut.limits[1]) < 0.05 && vOut.limits[1] >= 40, `${vIn.equivalent.toFixed(2)} .. ${vOut.equivalent.toFixed(2)} m`);
await d('camera', 'overview', true);
await d('render');
await receive({ type: 'select', deviceId: 'tv' });
await d('render');
await page.mouse.move(200, 300);
await page.mouse.down();
await page.mouse.move(300, 420, { steps: 6 });
await page.mouse.up();
for (let i = 0; i < 4; i++) await page.mouse.wheel(0, 500);
await step(1.0);
check('gestures never fight a fly-to', (await d('intent')) === 'device' && !(await d('cameraState')).flying);
await receive({ type: 'select', deviceId: null });
await step(0.8);
await d('camera', 'overview', true);
await d('render');
const cz = await d('cameraState');
const cave = layout.zones.find((z) => z.id === 'man_cave').rect;
const tapAt = project(cz, layoutToWorld([(cave[0] + cave[2]) / 2, 0, (cave[1] + cave[3]) / 2]));
await page.mouse.dblclick(tapAt.x, tapAt.y);
const dz = await d('cameraState');
await step(1.0);
check('double tap a zone frames it', dz.flying && (await d('intent')) === 'box');

// Unknown and malformed messages.
const before = (await out()).length;
const errCount = errors.length;
await receive({ type: 'not_a_real_message', foo: 1 });
await receive({ type: 'tab', tab: 'bogus' });
await receive({ nope: true });
await step(0.2);
const after = (await out()).filter((m, i) => i >= before && m.type === 'log');
check('unknown messages are ignored (no error, no log)', errors.length === errCount && after.length === 0 && (await look()).tab === 'climate');
await receive('{not json');
const bad = (await out()).filter((m) => m.type === 'log' && m.level === 'error');
check('malformed JSON is logged, not thrown', bad.length === 1 && errors.length === errCount);

// --- Bridge 1.3 (design 9) ------------------------------------------------------------------------------
const touch = (phase, id, x, y) => d('touch', phase, id, x, y);
const tap1 = async (x, y) => {
  await touch('down', 1, x, y);
  await touch('up', 1, x, y);
};
const sentNow = () => d('sent');
const has = (list, m) => list.some((x) => Object.entries(m).every(([k, v]) => x[k] === v));
const ALLOWED = new Set(['haptic', 'egg', 'want', 'cameraMoved', 'anchors', 'log']);
await receive({ type: 'prefs', reduceMotion: false });
await receive({ type: 'tab', tab: 'devices' });
await receive({ type: 'camera', preset: 'overview' });
await receive({ type: 'viewport', insetTop: INSETS.peek[0], insetBottom: INSETS.peek[1] });
await step(1.5);

// want tilt: on while visible and Reduce Motion is off.
msgs = await out();
check('want tilt is sent after init (page visible, Reduce Motion off)', has(msgs, { type: 'want', tilt: true }));
await d('clearSent');
await receive({ type: 'prefs', reduceMotion: true });
await receive({ type: 'prefs', reduceMotion: false });
let sent = await sentNow();
check('want tilt turns off with Reduce Motion and back on', sent.filter((m) => m.type === 'want').map((m) => m.tilt).join() === 'false,true');

// 9.2 interactive viewport: applied in the very next frame, no easing.
await receive({ type: 'viewport', insetTop: 62, insetBottom: 420, interactive: true });
await d('render');
let cs = await d('cameraState');
check('interactive viewport applies within one frame', cs.band.bottom === 420 && Math.abs(cs.shiftY - (420 - 62) / cs.height) < 1e-9, `band ${cs.band.top}/${cs.band.bottom}`);
// Anchors keep up at 30 per second while the sheet is dragged (real frames, insets every frame).
const before3 = (await out()).length;
await page.evaluate(
  () =>
    new Promise((resolve) => {
      const t0 = performance.now();
      const f = () => {
        const t = performance.now() - t0;
        window.homedt.receive({ type: 'viewport', insetTop: 62, insetBottom: 266 + 220 * Math.sin((t / 1000) * Math.PI), interactive: true });
        if (t < 1000) requestAnimationFrame(f);
        else resolve();
      };
      requestAnimationFrame(f);
    }),
);
const dragAnchors = (await out()).slice(before3).filter((m) => m.type === 'anchors');
check('anchors keep up at about 30 per second during a sheet drag', dragAnchors.length >= 24 && dragAnchors.length <= 33, `${dragAnchors.length} in 1 s`);
// Pulling below peek zooms in up to 1.15x; the final message settles back with the spring.
await receive({ type: 'viewport', insetTop: 62, insetBottom: 150, interactive: true });
const pulled = await d('pull');
await receive({ type: 'viewport', insetTop: 62, insetBottom: 120, interactive: true });
const pulledMore = await d('pull');
await receive({ type: 'viewport', insetTop: INSETS.peek[0], insetBottom: INSETS.peek[1], interactive: false });
await step(0.1);
const settling = await d('pull');
await step(2);
check('pull below peek zooms in, never past 1.15x, and settles on release', pulled > 1.08 && pulledMore > pulled && pulledMore <= 1.15 && settling < pulledMore && settling > 1 && Math.abs((await d('pull')) - 1) < 1e-3, `${pulled.toFixed(3)} -> ${pulledMore.toFixed(3)}, settling ${settling.toFixed(3)}`);

// 9.4 tab cameras.
await receive({ type: 'tab', tab: 'glow' });
await step(0.4);
const glowMid = await d('cameraState');
await step(0.8);
const glowView = await d('view');
check('tab glow glides to the man cave (0.9 s) without counting as moved', glowMid.flying && (await d('intent')) === 'tab' && glowView.equivalent < 40 && !(await d('moved')), `${glowView.equivalent.toFixed(1)} m`);
await receive({ type: 'tab', tab: 'moods' });
await step(1.2);
const m1 = (await d('view')).az;
await step(3);
const m2 = (await d('view')).az;
check('tab moods drifts slowly (12 s loop, up to 8 degrees)', Math.abs(m2 - m1) > 0.02 && Math.abs(m2 - m1) < (16 * Math.PI) / 180, `${(((m2 - m1) * 180) / Math.PI).toFixed(1)} degrees in 3 s`);
await receive({ type: 'tab', tab: 'devices' });
await step(1.2);

// 9.3 cameraMoved: a pan leaves the default, a double tap on empty floor returns to it.
await d('clearSent');
let grab1 = floorUnder(await d('cameraState'), 200, 300);
await touch('down', 1, 200, 300);
let stick = 0;
for (let i = 1; i <= 8; i++) {
  await touch('move', 1, 200 + i * 8, 300 + i * 3);
  await step(1 / 30);
  stick = Math.max(stick, offBy(await d('cameraState'), grab1, 200 + i * 8, 300 + i * 3));
}
await touch('up', 1, 264, 324);
const panAt = (v) => [v.target[0], v.target[2]];
const p0 = panAt(await d('view'));
await step(0.6);
const p1 = panAt(await d('view'));
await step(1.0);
const p2 = panAt(await d('view'));
sent = await sentNow();
const panGlide = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
const panTail = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
check('one-finger pan: the grabbed floor point stays under the finger (within 3 pt)', stick <= 3, `worst ${stick.toFixed(2)} pt`);
check('cameraMoved true when a pan leaves the tab default', has(sent, { type: 'cameraMoved', moved: true }) && (await d('moved')));
check('pan has momentum that dies out in about 0.6 s', panGlide > 0.2 && panTail < panGlide * 0.05, `${panGlide.toFixed(2)} m glide, ${panTail.toFixed(3)} after`);

// The orbit drag: same start, same feel, the target never moves.
await receive({ type: 'dragMode', mode: 'orbit' });
await receive({ type: 'camera', preset: 'overview' });
await step(1.2);
await d('clearSent');
await touch('down', 1, 200, 300);
const firstTarget = { v: null };
for (let i = 1; i <= 8; i++) {
  await touch('move', 1, 200 + i * 14, 300 + i * 2);
  await step(1 / 30);
  if (i === 1) firstTarget.v = (await d('view')).target;
}
await touch('up', 1, 312, 316);
const atRelease = await d('view');
await step(0.6);
const afterMomentum = await d('view');
await step(1.0);
const settled = await d('view');
sent = await sentNow();
const glide = Math.abs(afterMomentum.az - atRelease.az);
const tail = Math.abs(settled.az - afterMomentum.az);
const drift = Math.max(...[atRelease, afterMomentum, settled].map((v) => Math.hypot(...v.target.map((x, k) => x - firstTarget.v[k]))));
check('cameraMoved true when an orbit leaves the tab default', has(sent, { type: 'cameraMoved', moved: true }) && (await d('moved')));
check('orbit has momentum that dies out in about 0.6 s', glide > 0.05 && tail < glide * 0.05, `${((glide * 180) / Math.PI).toFixed(1)} degrees glide, ${((tail * 180) / Math.PI).toFixed(2)} after`);
check('orbit mode never pans: the target stays put during a drag and its momentum', drift < 1e-6, `${drift.toExponential(1)} m`);
await d('clearSent');
const [fx, fy] = await d('screenOf', 6.6, 0, 12.5);
await tap1(fx, fy);
await tap1(fx, fy);
sent = await sentNow();
await step(1.2);
check('double tap on empty floor returns to the tab default (cameraMoved false, light haptic)', has(sent, { type: 'cameraMoved', moved: false }) && has(sent, { type: 'haptic', style: 'light' }) && (await d('intent')) === 'tab' && !(await d('moved')));

await receive({ type: 'dragMode', mode: 'pan' });

// Two-finger twist: a light haptic every 90 degrees.
await d('clearSent');
await touch('down', 1, 101, 400);
await touch('down', 2, 301, 400);
for (let i = 1; i <= 24; i++) {
  const a = (i * 5 * Math.PI) / 180;
  await touch('move', 2, 201 + 100 * Math.cos(a), 400 + 100 * Math.sin(a));
  await touch('move', 1, 201 - 100 * Math.cos(a), 400 - 100 * Math.sin(a));
  await step(1 / 30);
}
await touch('up', 1, 0, 0);
await touch('up', 2, 0, 0);
await step(0.05);
sent = await sentNow();
check('rotation: one light haptic per 90 degrees (120 degree twist)', sent.filter((m) => m.type === 'haptic' && m.style === 'light').length === 1);
await receive({ type: 'camera', preset: 'overview' });
await step(1.2);

// Parallax: full phone tilt turns the camera but moves no visible anchor more than 6 pt.
await d('render');
const a0 = await d('anchors');
await d('tilt', 0.6, -0.6, true);
await d('render');
const a1 = await d('anchors');
const shifts = Object.keys(a0).filter((k) => a0[k][2] && a1[k][2]).map((k) => Math.hypot(a1[k][0] - a0[k][0], a1[k][1] - a0[k][1]));
check('parallax moves anchors, never more than 6 pt', Math.max(...shifts) > 1 && Math.max(...shifts) <= 6, `max ${Math.max(...shifts).toFixed(2)} pt`);
await d('tilt', 0, 0, true);
await d('render');

// --- Eggs and previews: nothing but haptic, egg, want, cameraMoved, anchors or log leaves the twin.
await d('clearSent');
const eggStart = (await out()).length;

// Car rev: three taps on the same car within 1.2 s; heavy x3 (Taycan soft x2); 3 s cooldown.
const tripleTap = async (id) => {
  const [x, y] = await d('carScreen', id);
  for (let i = 0; i < 3; i++) await tap1(x, y);
};
await tripleTap('car_1');
sent = await sentNow();
check('car rev: three taps start it (egg car_rev, heavy x3 90 ms apart)', has(sent, { type: 'egg', name: 'car_rev', active: true }) && has(sent, { type: 'haptic', style: 'heavy', count: 3, interval: 90 }));
await d('clearSent');
await tripleTap('car_1');
check('car rev: 3 s cooldown per car', !has(await sentNow(), { type: 'egg', name: 'car_rev', active: true }));
await step(2.0);
check('car rev: egg ends', has(await sentNow(), { type: 'egg', name: 'car_rev', active: false }));
await d('clearSent');
await tripleTap('car_3');
sent = await sentNow();
check('car rev: the Taycan plays soft x2', has(sent, { type: 'egg', name: 'car_rev', active: true }) && has(sent, { type: 'haptic', style: 'soft', count: 2, interval: 90 }));
await step(2.0);

// Comfy couch: long press 0.6 s on the couch.
await d('clearSent');
const [cx, cy] = await d('screenOf', 11.3, 0.44, 2.4);
await touch('down', 1, cx, cy);
await step(0.5);
const early = await sentNow();
await step(0.2);
await touch('up', 1, cx, cy);
sent = await sentNow();
check('comfy couch: long press 0.6 s starts it (egg, soft haptic), no tap', !has(early, { type: 'egg', name: 'comfy_couch' }) && has(sent, { type: 'egg', name: 'comfy_couch', active: true }) && has(sent, { type: 'haptic', style: 'soft' }) && !has(sent, { type: 'tap' }));
await step(3);
check('comfy couch: egg ends', has(await sentNow(), { type: 'egg', name: 'comfy_couch', active: false }));

// Shake for party: success on start, 8 s chase, the ball rises; a second shake ends it early.
await d('clearSent');
await receive({ type: 'shake' });
sent = await sentNow();
await step(4);
const midParty = await d('eggs');
await step(6);
check('party: shake starts it (egg, success haptic) and it ends after the 8 s chase and the rise', has(sent, { type: 'egg', name: 'party', active: true }) && has(sent, { type: 'haptic', style: 'success' }) && midParty.party && has(await sentNow(), { type: 'egg', name: 'party', active: false }));
await d('clearSent');
await receive({ type: 'shake' });
await step(2);
await receive({ type: 'shake' });
await step(1.4);
check('party: shaking again ends it early', has(await sentNow(), { type: 'egg', name: 'party', active: false }) && !(await d('eggs')).party);

// Two fingers. `path(k)` gives both fingers for k 0..1; fingers report one after the other, as on a phone.
const two = async (path, n, each) => {
  await touch('down', 1, ...path(0)[0]);
  await touch('down', 2, ...path(0)[1]);
  for (let i = 1; i <= n; i++) {
    const [a, b] = path(i / n);
    await touch('move', 1, ...a);
    await touch('move', 2, ...b);
    await step(1 / 30);
    await each?.(i, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
  }
  await touch('up', 1, 0, 0);
  await touch('up', 2, 0, 0);
};
const fresh = async (preset = 'overview') => {
  await d('camera', preset, true);
  await d('render');
  return d('view');
};

// Pinch zooms toward the point between the fingers, which may be anywhere (here off center and moving).
for (const preset of ['overview', 'man_cave']) {
  const z0 = await fresh(preset);
  const g = floorUnder(await d('cameraState'), 270, 420);
  let worstPinch = 0;
  await two((k) => [[250 - 40 * k, 420 + 10 * k], [290 + 60 * k, 420 + 10 * k]], 8, async (i, mid) => {
    if (i > 1) worstPinch = Math.max(worstPinch, offBy(await d('cameraState'), g, ...mid));
  });
  const z1 = await d('view');
  await step(0.8);
  const coast = offBy(await d('cameraState'), g, 280, 430);
  check(`pinch keeps the floor point under the fingers (${preset}, within 4 pt)`, worstPinch <= 4 && z1.equivalent < z0.equivalent * 0.5 && Math.abs(z1.el - z0.el) < 1e-9, `worst ${worstPinch.toFixed(2)} pt, ${z0.equivalent.toFixed(1)} -> ${z1.equivalent.toFixed(1)} m, ${coast.toFixed(1)} pt after the momentum`);
}

// A twist turns around the point between the fingers.
{
  const z0 = await fresh('man_cave');
  const g = floorUnder(await d('cameraState'), 230, 400);
  let worstTwist = 0;
  await two((k) => [[230 - 90 * Math.cos(k), 400 - 90 * Math.sin(k)], [230 + 90 * Math.cos(k), 400 + 90 * Math.sin(k)]], 10, async (i, mid) => {
    if (i > 1) worstTwist = Math.max(worstTwist, offBy(await d('cameraState'), g, ...mid));
  });
  const turned = (await d('view')).az - z0.az;
  check('twist turns around the point between the fingers (within 4 pt)', worstTwist <= 4 && Math.abs(turned - 1) < 0.05, `worst ${worstTwist.toFixed(2)} pt over ${((turned * 180) / Math.PI).toFixed(0)} degrees`);
}

// Two fingers down or up together tilt, and only tilt; a pinch or twist never does.
const t0 = await fresh();
await two((k) => [[141, 350 + 64 * k], [261, 350 + 58 * k]], 8);
const t1 = await d('view');
check('two fingers down together tilt without zooming, turning or panning', t1.el - t0.el > 0.1 && Math.abs(t1.az - t0.az) < 1e-9 && Math.abs(t1.equivalent / t0.equivalent - 1) < 0.03, `${(((t1.el - t0.el) * 180) / Math.PI).toFixed(0)} degrees, zoom ${(t1.equivalent / t0.equivalent).toFixed(3)}`);
await two((k) => [[141, 300 + 300 * k], [261, 300 + 300 * k]], 12);
const tOver = await d('view');
await step(1.2);
const tBack = await d('view');
check('tilt stops at 70 degrees with a rubber band', tOver.el > (70 * Math.PI) / 180 && tOver.el < (84 * Math.PI) / 180 && Math.abs(tBack.el - (70 * Math.PI) / 180) < 1e-3, `${((tOver.el * 180) / Math.PI).toFixed(1)} -> ${((tBack.el * 180) / Math.PI).toFixed(1)}`);
let maxTilt = 0;
for (const path of [
  (k) => [[201, 380 + 4 * k], [201, 320 - 80 * k]], // a vertical pinch, one finger nearly still
  (k) => [[201 - 100 * Math.cos(k), 380 - 100 * Math.sin(k)], [201 + 100 * Math.cos(k), 380 + 100 * Math.sin(k)]], // a twist
  (k) => [[141 + 60 * k, 380 + 12 * k], [261 + 60 * k, 380 + 12 * k]], // sideways
]) {
  const a = await fresh();
  await two(path, 8);
  maxTilt = Math.max(maxTilt, Math.abs((await d('view')).el - a.el));
}
check('a pinch, a twist and a sideways move never tilt', maxTilt < 1e-9);

// Bounds: hard flings in every direction (both views). The building's middle ends up on screen.
{
  const mid = layoutToWorld([W2, 1.5, L2]);
  const b = layout.building;
  let worstMargin = Infinity;
  let outside = 0;
  for (const preset of ['overview', 'top']) {
    for (let k = 0; k < 4; k++) {
      await fresh(preset);
      const [dx, dy] = [Math.cos((k * Math.PI) / 2 + 0.6), Math.sin((k * Math.PI) / 2 + 0.6)];
      for (let n = 0; n < 3; n++) {
        await touch('down', 1, 200, 320);
        for (let i = 1; i <= 5; i++) {
          await touch('move', 1, 200 + dx * i * 38, 320 + dy * i * 38);
          await step(1 / 30);
        }
        await touch('up', 1, 0, 0);
        await step(n < 2 ? 0.2 : 1.2);
      }
      const cam = await d('cameraState');
      const p = project(cam, mid);
      worstMargin = Math.min(worstMargin, p.x, cam.width - p.x, p.y - cam.band.top, cam.height - cam.band.bottom - p.y);
      const [tx, , tz] = (await d('view')).target;
      outside = Math.max(outside, -1 - tx, tx - b.width - 1, tz - 1, -b.length - 1 - tz);
    }
  }
  check('pan is bounded: after hard flings the middle of the building springs back on screen', worstMargin > 0 && outside < 1e-3, `${worstMargin.toFixed(0)} pt inside the visible band at worst`);
}
// Up close the whole floor is in reach, but never more than a meter past the walls.
{
  await fresh('man_cave');
  let past = 0;
  for (let n = 0; n < 6; n++) {
    await touch('down', 1, 300, 420);
    for (let i = 1; i <= 5; i++) {
      await touch('move', 1, 300 - i * 45, 420 - i * 45);
      await step(1 / 30);
    }
    past = Math.max(past, (await d('view')).target[0] - layout.building.width - 1);
    await touch('up', 1, 0, 0);
    await step(n < 5 ? 0.1 : 1.2);
  }
  const [x] = (await d('view')).target;
  check('pan past a wall stretches softly and springs back to a meter outside it', past > 0.05 && past < 6 && x <= layout.building.width + 1 + 1e-3 && x > layout.building.width, `${past.toFixed(2)} m past, back to x ${x.toFixed(2)}`);
}

// Orbit after a pan: turns around what is in the middle of the visible band, without a jump.
{
  await fresh();
  await two((k) => [[161 - 50 * k, 400], [241 + 50 * k, 400]], 8);
  await step(1);
  await touch('down', 1, 200, 300);
  for (let i = 1; i <= 6; i++) {
    await touch('move', 1, 200 - i * 12, 300 + i * 8);
    await step(1 / 30);
  }
  await touch('up', 1, 0, 0);
  await step(1);
  await receive({ type: 'dragMode', mode: 'orbit' });
  const cam0 = await d('cameraState');
  const midY = (cam0.band.top + cam0.height - cam0.band.bottom) / 2;
  const center = (await d('view')).target;
  const start = offBy(cam0, center, cam0.width / 2, midY);
  await touch('down', 1, 200, 300);
  await touch('move', 1, 207, 300);
  await d('render');
  const first = floorUnder(cam0, cam0.width / 2, midY);
  const jump = offBy(await d('cameraState'), first, cam0.width / 2, midY);
  let drift = 0;
  const az0 = (await d('view')).az;
  for (let i = 1; i <= 8; i++) {
    await touch('move', 1, 207 + i * 15, 300 + i * 4);
    await step(1 / 30);
    drift = Math.max(drift, offBy(await d('cameraState'), center, cam0.width / 2, midY));
  }
  const turned = Math.abs((await d('view')).az - az0);
  await touch('up', 1, 0, 0);
  await step(1);
  await receive({ type: 'dragMode', mode: 'pan' });
  check('orbit after a pan turns around the middle of the visible band, without a jump', start < 1 && jump < 4 && drift < 1 && turned > 0.5, `jump ${jump.toFixed(2)} pt, middle drifts ${drift.toFixed(2)} pt over ${((turned * 180) / Math.PI).toFixed(0)} degrees`);
}

// The 2D view pans too, and never tilts.
{
  await fresh('top');
  const g = floorUnder(await d('cameraState'), 200, 300);
  await touch('down', 1, 200, 300);
  let worstTop = 0;
  for (let i = 1; i <= 6; i++) {
    await touch('move', 1, 200 - i * 10, 300 + i * 12);
    await step(1 / 30);
    worstTop = Math.max(worstTop, offBy(await d('cameraState'), g, 200 - i * 10, 300 + i * 12));
  }
  await touch('up', 1, 0, 0);
  await step(1);
  await two((k) => [[141, 300 + 60 * k], [261, 300 + 60 * k]], 8);
  await step(1);
  const v = await d('view');
  check('2D view: one finger pans (within 3 pt), two fingers up or down never tilt it', worstTop <= 3 && Math.abs(v.el - Math.PI / 2) < 1e-9 && v.fov < 2, `worst ${worstTop.toFixed(2)} pt`);
}
await receive({ type: 'camera', preset: 'overview' });
await step(1.2);

// Toy diorama: pinch out past the overview (rigid haptic at the limit), hold 0.5 s, tap to land.
await d('clearSent');
await touch('down', 1, 51, 400);
await touch('down', 2, 351, 400);
for (let i = 1; i <= 14; i++) {
  await touch('move', 1, 51 + i * 10, 400);
  await touch('move', 2, 351 - i * 10, 400);
  await step(1 / 30);
}
const beforeHold = await sentNow();
await step(0.7);
sent = await sentNow();
check('zoom: rigid haptic once at the outer limit (rubber band)', beforeHold.filter((m) => m.type === 'haptic' && m.style === 'rigid').length === 1);
check('diorama: holding past the limit 0.5 s lifts it (egg, light haptic)', !has(beforeHold, { type: 'egg', name: 'diorama' }) && has(sent, { type: 'egg', name: 'diorama', active: true }) && has(sent, { type: 'haptic', style: 'light' }));
await touch('up', 1, 0, 0);
await touch('up', 2, 0, 0);
await step(1.5);
await d('clearSent');
await tap1(201, 300);
sent = await sentNow();
await step(2);
const landed = await sentNow();
check('diorama: a tap drops it back (rigid on landing, egg ends, no device tap)', !has(sent, { type: 'tap' }) && has(landed, { type: 'haptic', style: 'rigid' }) && has(landed, { type: 'egg', name: 'diorama', active: false }));
await d('egg', 'diorama');
await step(1.5);
await d('clearSent');
await touch('down', 1, 181, 400);
await touch('down', 2, 221, 400);
for (let i = 1; i <= 8; i++) {
  await touch('move', 1, 181 - i * 12, 400);
  await touch('move', 2, 221 + i * 12, 400);
  await step(1 / 30);
}
await touch('up', 1, 0, 0);
await touch('up', 2, 0, 0);
await step(2);
check('diorama: pinching back in drops it too', has(await sentNow(), { type: 'egg', name: 'diorama', active: false }));
await receive({ type: 'camera', preset: 'overview' });
await step(1.2);

// 9.5 previews hand over to the real state.
await receive({ type: 'state', state: { entity_id: 'light.man_cave', state: 'on', attributes: { brightness: 200, color_temp_kelvin: 2700 } } });
await step(0.5);
await receive({ type: 'preview', deviceId: 'man_cave_light', attributes: { brightness: 51 } });
await step(2 / 30);
const pv1 = await d('probe', 'man_cave_light');
await receive({ type: 'state', state: { entity_id: 'light.man_cave', state: 'on', attributes: { brightness: 51, color_temp_kelvin: 2700 } } });
const pv2 = await d('probe', 'man_cave_light');
await step(0.3);
const pv3 = await d('probe', 'man_cave_light');
check('preview: brightness follows at once (no 150 ms throttle)', pv1.previewing && Math.abs(pv1.level - 0.2) < 0.01, `level ${pv1.level.toFixed(3)}`);
check('preview then state: the real state takes over without a jump', !pv2.previewing && Math.abs(pv2.level - pv1.level) < 0.01 && Math.abs(pv3.level - 0.2) < 0.01);
await receive({ type: 'preview', deviceId: 'man_cave_light', attributes: { brightness: 250 } });
await step(0.1);
await receive({ type: 'preview', deviceId: 'man_cave_light', clear: true });
await step(0.5);
const pv4 = await d('probe', 'man_cave_light');
check('preview clear: back to the last real state', !pv4.previewing && Math.abs(pv4.level - 0.2) < 0.01);
// Garage: lifts up to 15%, drops back with a bounce on clear, real position takes over.
await receive({ type: 'preview', deviceId: 'garage_door', attributes: { current_position: 40 } });
await step(0.6);
const g1 = await d('garage');
await receive({ type: 'preview', deviceId: 'garage_door', clear: true });
const drops = [];
for (let i = 0; i < 30; i++) {
  await step(1 / 30);
  drops.push((await d('garage')).value);
}
const firstLow = drops.findIndex((v) => v < 0.004);
const bounce = Math.max(...drops.slice(firstLow));
check('preview garage: lifts to 15% at most', g1.previewing && Math.abs(g1.value - 0.15) < 0.005, `${(g1.value * 100).toFixed(1)}%`);
check('preview garage: release short drops back with a small bounce', firstLow > 0 && bounce > 0.004 && bounce < 0.05 && drops[drops.length - 1] < 1e-3, `bounce ${(bounce * 100).toFixed(1)}%`);
await receive({ type: 'preview', deviceId: 'garage_door', attributes: { current_position: 15 } });
await step(0.6);
const g2 = await d('garage');
await receive({ type: 'state', state: { entity_id: 'cover.garage_door', state: 'opening', attributes: { current_position: 30 } } });
const g3 = await d('garage');
await step(1.2);
const g4 = await d('garage');
check('preview garage then state: the real position takes over from 15%', !g3.previewing && Math.abs(g3.value - g2.value) < 0.005 && Math.abs(g4.value - 0.3) < 0.005);
await receive({ type: 'state', state: { entity_id: 'cover.garage_door', state: 'closed', attributes: { current_position: 0 } } });
await receive({ type: 'preview', deviceId: 'tv_stand_strip', attributes: { rgb_color: [255, 0, 120] } });
await receive({ type: 'preview', deviceId: 'thermostat', attributes: { temperature: 74 } });
await receive({ type: 'preview', deviceId: 'tv', attributes: { volume_level: 0.8 } });
await receive({ type: 'preview', deviceId: 'soundbar', attributes: { volume_level: 0.6 } });
await step(0.5);
for (const id of ['tv_stand_strip', 'thermostat', 'tv', 'soundbar']) await receive({ type: 'preview', deviceId: id, clear: true });
await step(0.5);
// The lot around the building is scenery: no anchors, no taps, a double tap there recenters.
const lot = await d('surroundings');
const anchorIds = Object.keys(await d('anchors'));
check('surroundings are built and stay out of anchors', lot && lot.trees >= 6 && lot.bushes >= 6 && lot.hedges > 40 && anchorIds.length === devices.length, JSON.stringify(lot));
await d('clearSent');
for (const [x, z] of [[3.6, -4.5], [-3.6, 2.5], [-4.2, 11.5], [8.0, -11]]) {
  const [sx, sy] = await d('screenOf', x, 0.5, z);
  await tap1(sx, sy);
  await step(0.5);
}
check('taps on the driveway, trees and street pick nothing', !has(await sentNow(), { type: 'tap' }));
await touch('down', 1, 200, 300);
for (let i = 1; i <= 4; i++) {
  await touch('move', 1, 200 + i * 15, 300);
  await step(1 / 30);
}
await touch('up', 1, 260, 300);
await step(1);
await d('clearSent');
const [lx, ly] = await d('screenOf', 3.6, 0, -4.5);
await tap1(lx, ly);
await tap1(lx, ly);
await step(1.2);
check('double tap on the driveway (empty space) returns to the tab default', has(await sentNow(), { type: 'cameraMoved', moved: false }) && !(await d('moved')));
const eggMsgs = (await out()).slice(eggStart);
const bad3 = eggMsgs.filter((m) => !ALLOWED.has(m.type));
check('eggs and previews send only haptic, egg, want, cameraMoved, anchors or log (no service intent)', bad3.length === 0, bad3.map((m) => m.type).join(', '));
check('every egg sent start and end', ['car_rev', 'comfy_couch', 'party', 'diorama'].every((n) => has(eggMsgs, { type: 'egg', name: n, active: true }) && has(eggMsgs, { type: 'egg', name: n, active: false })));

// --- Bridge 1.4: people (design 11) -------------------------------------------------------------------------
{
  const P = (id, present, extra = {}) => ({ id, present, ghost: false, override: null, since: null, ...extra });
  const person = async (id) => (await d('people')).find((x) => x.id === id);
  await d('setHour', 15);
  const away0 = await person('sid');
  check('people: everyone starts away, faded at home (Sid at his desk)', !away0.here && away0.opacity < 0.5 && away0.position[0] === 11 && away0.position[1] === 15.5, JSON.stringify(away0));
  await d('clearSent');
  await receive({ type: 'people', people: [P('aayush', true, { override: 'coding', since: new Date().toISOString() }), P('sid', false)] });
  await step(22);
  sent = await sentNow();
  const a = await person('aayush');
  check(
    'people: Aayush arrives (door, wave, walk), codes on the couch corner and personActivity says so',
    has(sent, { type: 'personActivity', id: 'aayush', activity: 'coding', spot: 'couch_corner' }) && a.move === 'laptop_sit' && a.opacity === 1,
    JSON.stringify(a),
  );
  await receive({ type: 'camera', preset: 'man_cave' });
  await step(1.5);
  const [ax, ay] = await d('personScreen', 'aayush');
  await d('clearSent');
  await tap1(ax, ay);
  await step(0.3);
  sent = await sentNow();
  check('tap on an avatar sends personTap (not a device tap)', has(sent, { type: 'personTap', id: 'aayush' }) && !has(sent, { type: 'tap' }));
  await d('clearSent');
  await touch('down', 1, ax, ay);
  await step(0.75);
  await touch('up', 1, ax, ay);
  await step(0.3);
  sent = await sentNow();
  check('long press on an avatar sends personLongPress (and no comfy couch)', has(sent, { type: 'personLongPress', id: 'aayush' }) && !has(sent, { type: 'egg', name: 'comfy_couch' }));
  const anchorsNow = await d('anchors');
  check('avatars are never anchors-pinned devices', Object.keys(anchorsNow).length === devices.length && Object.keys(anchorsNow).every((k) => devices.some((dv) => dv.id === k)));
  await receive({ type: 'people', people: [P('aayush', true, { ghost: true }), P('sid', false)] });
  await step(25);
  const g = await person('aayush');
  check('ghost mode: shown as away (leaves by the door, rests faded at home)', !g.here && g.opacity < 0.5 && g.position[0] === 10.9 && g.position[1] === 3.7, JSON.stringify(g));
  await receive({ type: 'people', people: [P('aayush', false), P('sid', false)] });
  await receive({ type: 'camera', preset: 'overview' });
  await step(2);
}

// --- Render on demand and quality tiers (perf pass) ---------------------------------------------------
await d('resetEggs');
await d('resume');
await receive({ type: 'camera', preset: 'overview' });
await receive({ type: 'tilt', pitch: 0, roll: 0 });
await page.waitForTimeout(2500);
const drawn = async (ms) => {
  const a = (await d('stats')).frames;
  await page.waitForTimeout(ms);
  return (await d('stats')).frames - a;
};
const idleFrames = await drawn(1500);
check('render on demand: no frames while nothing changes', idleFrames === 0, `${idleFrames} frames in 1.5 s`);
await receive({ type: 'state', state: { entity_id: 'light.man_cave', state: 'off', attributes: {} } });
const changeFrames = await drawn(600);
const afterFrames = await drawn(2000);
const settledFrames = await drawn(1000);
check('a state change draws frames, then the twin sleeps again', changeFrames > 5 && settledFrames === 0, `${changeFrames} in 0.6 s, ${afterFrames} in the next 2 s, ${settledFrames} after`);
for (let i = 0; i < 20; i++) await receive({ type: 'tilt', pitch: 0.002 * Math.sin(i), roll: 0.002 * Math.cos(i) });
const jitterFrames = await drawn(800);
check('tilt noise inside the dead zone keeps the twin asleep', jitterFrames === 0, `${jitterFrames} frames`);
await receive({ type: 'tilt', pitch: 0.12, roll: 0 });
const tiltFrames = await drawn(800);
check('a real tilt wakes the parallax', tiltFrames > 5, `${tiltFrames} frames`);
await receive({ type: 'tilt', pitch: 0, roll: 0 });
await page.waitForTimeout(1200);
await page.evaluate(() => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
  document.dispatchEvent(new Event('visibilitychange'));
});
await receive({ type: 'state', state: { entity_id: 'light.man_cave', state: 'on', attributes: { brightness: 255 } } });
const hiddenFrames = await drawn(800);
await page.evaluate(() => {
  delete document.visibilityState;
  document.dispatchEvent(new Event('visibilitychange'));
});
const shownFrames = await drawn(800);
check('nothing is drawn while the page is hidden (app in the background)', hiddenFrames === 0 && shownFrames > 0, `${hiddenFrames} hidden, ${shownFrames} after`);
await d('pause');
check('Chrome on a Mac picks the full tier', (await d('stats')).tier === 'full');
{
  const ctx = await browser.newContext({
    viewport: { width: 393, height: 852 },
    deviceScaleFactor: 3,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1',
  });
  const p = await ctx.newPage();
  await p.goto(`${server.url}?shots`);
  await p.waitForFunction(() => window.__twin?.debug);
  await p.evaluate(() => window.__twin.debug.ready);
  await p.evaluate(() => window.__twin.debug.render());
  const st = await p.evaluate(() => window.__twin.debug.stats());
  check('an iPhone picks the phone tier: lighter cars, pixel ratio 1.25, no reflection pass', st.tier === 'phone' && st.dpr === 1.25 && !st.reflections && st.triangles < 400000, `${st.tier}, dpr ${st.dpr}, ${st.triangles} tris, ${st.calls} calls`);

  // No long frames. Every program is compiled (and drawn once) at load, so no flow builds one later,
  // and adaptive quality sheds bloom and the yard's detail without a shader change.
  const flows = await p.evaluate(() => {
    const d = window.__twin.debug;
    const gl = document.querySelector('canvas').getContext('webgl2');
    const px = new Uint8Array(4);
    const W = innerWidth;
    const H = innerHeight;
    const at0 = d.programs().length;
    const steps = [
      ['sheet drag', (i) => d.send({ type: 'viewport', insetTop: 62, insetBottom: 266 + ((Math.sin(i / 12) + 1) / 2) * 273, interactive: true })],
      ['pan', (i) => (i === 0 ? d.touch('down', 3, W / 2, H / 2) : i === 59 ? d.touch('up', 3, W / 2, H / 2) : d.touch('move', 3, W / 2 + i * 3, H / 2))],
      ['orbit', (i) => (i === 0 ? (d.send({ type: 'dragMode', mode: 'orbit' }), d.touch('down', 3, W / 2, H / 2)) : i === 59 ? d.touch('up', 3, W / 2, H / 2) : d.touch('move', 3, W / 2 + i * 3, H / 2))],
      ['select', (i) => i === 0 && d.select('man_cave_light')],
      ['glow tab', (i) => i === 0 && (d.select(null), d.send({ type: 'tab', tab: 'glow' }))],
      ['moods tab and a mood', (i) => i === 0 && (d.send({ type: 'tab', tab: 'moods' }), d.mood('movie', [120, 60, 255]))],
      ['climate tab, heating', (i) => i === 0 && (d.send({ type: 'tab', tab: 'climate' }), d.setState('heating'))],
      ['CO alert', (i) => i === 0 && (d.send({ type: 'tab', tab: 'devices' }), d.setState('co_alert'))],
      ['garage opening', (i) => i === 0 && d.setState('garage_open')],
      ['party', (i) => i === 0 && (d.setState('idle'), d.egg('party'))],
      ['comfy couch', (i) => i === 0 && d.egg('comfy_couch')],
      ['car rev', (i) => i === 0 && d.egg('car_rev')],
      ['diorama', (i) => (i === 0 || i === 40) && d.egg('diorama')],
      ['top view', (i) => i === 0 && d.camera('top', false)],
      ['offline', (i) => i === 0 && d.send({ type: 'status', online: false })],
      ['Reduce Motion cut', (i) => i === 0 && (d.send({ type: 'status', online: true }), d.send({ type: 'prefs', reduceMotion: true }), d.camera('parking', false))],
      ['people arrive', (i) => i === 0 && (d.send({ type: 'prefs', reduceMotion: false }), d.presence([{ id: 'aayush', present: true, override: 'coding' }, { id: 'sid', present: true }]))],
      ['people gaming', (i) => i === 0 && d.send({ type: 'state', state: { entity_id: 'media_player.ps5', state: 'playing', attributes: {} } })],
      ['people dance', (i) => i === 0 && d.mood('party', [255, 61, 166])],
      ['people leave', (i) => i === 0 && d.presence([{ id: 'aayush', present: false }, { id: 'sid', present: false }])],
      ['shed bloom and detail', (i) => (i === 0 ? (d.shed('bloom'), d.shed('detail')) : i === 30 && (d.shed('bloom', false), d.shed('detail', false)))],
    ];
    const out = [];
    for (const [name, each] of steps) {
      const before = d.programs().length;
      let worst = 0;
      for (let i = 0; i < 90; i++) {
        const t0 = performance.now();
        each(i);
        d.step(1 / 60);
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
        worst = Math.max(worst, performance.now() - t0);
      }
      out.push({ name, added: d.programs().length - before, worst: Math.round(worst) });
    }
    return { at0, out, after: d.programs().length };
  });
  const added = flows.out.filter((f) => f.added > 0);
  check('no flow compiles a shader program after load (phone tier)', added.length === 0 && flows.after === flows.at0, added.map((f) => `${f.name} +${f.added}`).join(', ') || `${flows.at0} programs throughout`);
  const worst = flows.out.reduce((a, f) => (f.worst > a.worst ? f : a));
  check('no frame over 50 ms in any flow (phone tier, headless, GPU-synced)', worst.worst <= 50, `worst ${worst.worst} ms (${worst.name})`);
  await ctx.close();
}

check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));

await browser.close();
await server.close();

const failed = results.filter((r) => !r.ok);
mkdirSync(SHOTS_DIR, { recursive: true });
writeFileSync(join(SHOTS_DIR, 'tests.json'), JSON.stringify({ date: new Date().toISOString(), passed: results.length - failed.length, failed: failed.length, framing, results }, null, 2) + '\n');
console.log(`\n${results.length - failed.length}/${results.length} tests passed`);
if (failed.length) process.exit(1);
