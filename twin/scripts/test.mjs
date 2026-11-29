// npm run test (also part of npm run verify): bridge 1.2 tests in headless Chrome with a fake native
// message handler, so the twin behaves exactly as inside the app.
//   anchors:  three known devices projected independently (three.js camera rebuilt from raw camera state,
//             lens shift applied by hand) must match the `anchors` message within 2 pt
//   viewport: at peek, half and full the building's projected box sits inside the band with a 4% margin
//             and fills at least 80% of the limiting dimension (computed here, not by the twin)
//   messages: every 1.2 inbound message has its effect; unknown messages are ignored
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

// --- Gestures (design 5.1) ------------------------------------------------------------------------------
await d('viewport', ...INSETS.peek, true);
await d('camera', 'overview', true);
await d('render');
const v0 = await d('view');
await page.mouse.move(200, 300);
await page.mouse.down();
await page.mouse.move(240, 340, { steps: 6 });
await page.mouse.up();
await d('render');
const v1 = await d('view');
check('one-finger drag pans (the camera stops refitting)', (await d('intent')) === 'free' && Math.hypot(v1.target[0] - v0.target[0], v1.target[2] - v0.target[2]) > 0.5);
for (let i = 0; i < 40; i++) await page.mouse.wheel(0, -400);
await d('render');
const vIn = await d('view');
for (let i = 0; i < 40; i++) await page.mouse.wheel(0, 600);
await d('render');
const vOut = await d('view');
check('zoom stops at 6 m in and the overview distance (or 40 m) out', Math.abs(vIn.equivalent - 6) < 0.05 && Math.abs(vOut.equivalent - vOut.limits[1]) < 0.05 && vOut.limits[1] >= 40, `${vIn.equivalent.toFixed(2)} .. ${vOut.equivalent.toFixed(2)} m`);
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
check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));

await browser.close();
await server.close();

const failed = results.filter((r) => !r.ok);
mkdirSync(SHOTS_DIR, { recursive: true });
writeFileSync(join(SHOTS_DIR, 'tests.json'), JSON.stringify({ date: new Date().toISOString(), passed: results.length - failed.length, failed: failed.length, framing, results }, null, 2) + '\n');
console.log(`\n${results.length - failed.length}/${results.length} tests passed`);
if (failed.length) process.exit(1);
