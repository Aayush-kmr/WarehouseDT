import * as THREE from 'three';
import { CSS2DObject, CSS2DRenderer } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import { RectAreaLightUniformsLib } from 'three/examples/jsm/lights/RectAreaLightUniformsLib.js';
import bundledLayout from '../../contracts/layout.json';
import bundledDevices from '../../contracts/devices.json';
import type { Device, DeviceFile, Layout } from './types';
import { StateStore } from './state';
import { BRIDGE_VERSION, isNative, listen, send, type Inbound, type Tab } from './bridge';
import { clock, Fade, smooth } from './clock';
import { Renderer } from './render';
import { CameraRig } from './camera';
import { loadEnvironment, loadGLTF } from './scene/assets';
import { setupWarehouse, type Warehouse } from './scene/warehouse';
import { buildCars, type CarRig } from './scene/cars';
import { createDeviceView, type AirLevel, type DeviceView, type Env } from './scene/devices';
import { hazeMaterial, moodWaveMaterial, radialTexture } from './scene/fx';
import { REFLECT_LAYER } from './scene/reflection';
import { P, toLayout } from './scene/coords';
import { SCENARIOS, scenarioStates, type Scenario } from './scenarios';
import { startMock } from './mock';

const params = new URLSearchParams(location.search);
const SHOTS = params.has('shots');
const MAX_LIGHTS = 6;
const MAX_SHADOWS = 2;

// --- Renderer, scene, camera --------------------------------------------------
const app = document.getElementById('app')!;
const scene = new THREE.Scene();
scene.background = backgroundTexture();
const camera = new THREE.PerspectiveCamera(32, window.innerWidth / window.innerHeight, 0.1, 300);
camera.layers.enable(REFLECT_LAYER);
const renderer = new Renderer(app, scene, camera, {
  dpr: SHOTS ? Number(params.get('dpr')) || window.devicePixelRatio : undefined,
  adaptive: !SHOTS,
});
RectAreaLightUniformsLib.init();

const labels = new CSS2DRenderer();
labels.setSize(window.innerWidth, window.innerHeight);
labels.domElement.className = 'labels';
if (!SHOTS) app.appendChild(labels.domElement);

const rig = new CameraRig(camera, renderer.gl.domElement);
rig.setLayout(bundledLayout as unknown as Layout);
const hemi = new THREE.HemisphereLight(0x9fb0ff, 0x241a14, 0.2);
hemi.layers.enable(REFLECT_LAYER);
scene.add(hemi);

// --- World state ----------------------------------------------------------------
const store = new StateStore();
let layout = bundledLayout as unknown as Layout; // validated by npm run check:contracts
let devices = (bundledDevices as unknown as DeviceFile).devices;
let warehouse: Warehouse | undefined;
let cars: CarRig[] = [];
let views: DeviceView[] = [];
const viewsRoot = new THREE.Group();
viewsRoot.name = 'devices';
let mode: 'view' | 'edit' = 'view';
let placingId: string | undefined;
let selectedId: string | null = null;
let security = true;
let tab: Tab = 'devices';
let lightsUsed = 0;
let shadowsUsed = 0;
const fixtureHome = new Map<string, { parent: THREE.Object3D; matrix: THREE.Matrix4 }>();

// Scene-wide moods driven by device states.
const haze = { level: new Fade(0), color: new THREE.Color(1, 0.12, 0.06), layers: [] as THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>[] };
const warm = new Fade(0);
const look = { exposure: new Fade(1), bloom: new Fade(0.9), env: new Fade(0.3) };
const mood = { t0: -1e9, color: new THREE.Color(), origin: new THREE.Vector2(), speed: 10, mesh: undefined as THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial> | undefined };
let hazards = false;
let lastWelcome = -1e9;

const env: Env = {
  get layout() {
    return layout;
  },
  setGarage(target, stateChange) {
    const g = warehouse?.garage;
    if (!g) return;
    const startsOpening = stateChange === 'opening' || (target > g.target && g.value() < 0.05);
    if (startsOpening && clock.now - lastWelcome > 1.5) {
      lastWelcome = clock.now;
      for (const c of cars) c.blink('welcome', 1200);
    }
    g.setTarget(target);
  },
  setHeating(on) {
    warm.set(on ? 1 : 0, 1.0);
  },
  setAirQuality(level: AirLevel) {
    const poor = level === 'poor';
    haze.level.set(poor || level === 'moderate' ? 1 : 0, 1.0);
    if (poor || level === 'moderate') haze.color.set(poor ? 0xff2412 : 0xff9a1a);
    hazards = poor;
    for (const c of cars) c.setHazard(poor);
  },
  allocLight(make, wantsShadow) {
    if (lightsUsed >= MAX_LIGHTS) return undefined;
    lightsUsed++;
    const l = make();
    l.castShadow = wantsShadow && shadowsUsed < MAX_SHADOWS;
    if (l.castShadow) shadowsUsed++;
    l.layers.enable(REFLECT_LAYER);
    return l;
  },
  bloom(obj) {
    renderer.bloom.selection.add(obj);
    obj.layers.enable(REFLECT_LAYER);
  },
  security: () => security,
};

// --- Build ------------------------------------------------------------------------
async function load(): Promise<void> {
  const [envMap, gltf] = await Promise.all([loadEnvironment(renderer.gl), loadGLTF(renderer.gl, './models/warehouse.glb')]);
  scene.environment = envMap;
  warehouse = setupWarehouse(gltf, layout);
  scene.add(warehouse.root, viewsRoot, ground());
  renderer.reflection.attach(warehouse.floor);
  for (const [id, f] of warehouse.fixtures) fixtureHome.set(id, { parent: f.parent!, matrix: f.matrix.clone() });
  if (warehouse.garage) {
    scene.add(warehouse.garage.group);
    const daylight = env.allocLight(() => new THREE.RectAreaLight(0xcfe0ff, 0, 1, 1), false);
    if (daylight) warehouse.garage.setLight(daylight as THREE.RectAreaLight);
  }
  cars = await buildCars(renderer.gl, layout, warehouse.placeholders, (m) => send({ type: 'log', level: 'warn', message: m }));
  for (const c of cars) {
    scene.add(c.root);
    // Reflections: body, glass and trim (lights join through the bloom selection); not floor decals.
    c.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && /^(paint|glass|trim)/.test((m.material as THREE.Material).name)) m.layers.enable(REFLECT_LAYER);
    });
    for (const m of c.lightMeshes) renderer.bloom.selection.add(m);
    c.setLights({ head: 0, tail: 0.0 });
  }
  buildHaze();
  buildMoodWave();
  buildDevices(devices);
  rig.setLayout(layout);
  rig.goPreset('overview', true);
}

function buildDevices(next: Device[]): void {
  if (!warehouse) return;
  // Return fixtures to the model before rebuilding (they were re-parented into views).
  for (const [id, home] of fixtureHome) {
    const f = warehouse.fixtures.get(id)!;
    home.parent.add(f);
    f.matrix.copy(home.matrix);
    f.matrix.decompose(f.position, f.quaternion, f.scale);
    f.traverse((o) => {
      for (const c of [...o.children]) if (c.name === 'rim') o.remove(c);
    });
  }
  viewsRoot.traverse((o) => {
    if (o instanceof CSS2DObject) o.element.remove();
  });
  viewsRoot.clear();
  lightsUsed = warehouse.garage ? 1 : 0;
  shadowsUsed = 0;
  devices = next;
  views = devices.map((d) => createDeviceView(d, env, viewsRoot, warehouse!.fixtures.get(d.id), warehouse!.anchors.get(d.id)));
  for (const v of views) v.update(store);
  if (selectedId) views.find((v) => v.device.id === selectedId)?.setSelected(true);
  updateLook(true);
}

function buildHaze(): void {
  const { width: W, length: L } = layout.building;
  [0.08, 0.35, 0.7, 1.1].forEach((y, i) => {
    const mat = hazeMaterial(i + 1);
    mat.uniforms.uSize.value.set(W, L);
    const m = new THREE.Mesh(new THREE.PlaneGeometry(W, L), mat);
    m.rotation.x = -Math.PI / 2;
    m.position.copy(P(W / 2, y, L / 2));
    m.renderOrder = 6 + i;
    m.visible = false;
    haze.layers.push(m);
    scene.add(m);
  });
}

function buildMoodWave(): void {
  const { width: W, length: L } = layout.building;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(W, L), moodWaveMaterial());
  m.rotation.x = -Math.PI / 2;
  m.position.copy(P(W / 2, 0.016, L / 2));
  m.renderOrder = 3;
  m.visible = false;
  mood.mesh = m;
  const cave = layout.zones.find((z) => z.id === 'man_cave')?.rect ?? [W * 0.75, 0, W, L * 0.25];
  const o = P((cave[0] + cave[2]) / 2, 0, (cave[1] + cave[3]) / 2);
  mood.origin.set(o.x, o.z);
  const far = Math.max(...[P(0, 0, 0), P(W, 0, 0), P(0, 0, L), P(W, 0, L)].map((c) => Math.hypot(c.x - o.x, c.z - o.z)));
  mood.speed = far / 1.5;
  scene.add(m);
}

function playMood(color: THREE.Color): void {
  mood.t0 = clock.now;
  mood.color.copy(color);
  for (const v of views) {
    if (!v.mood) continue;
    const p = v.root.position;
    const d = Math.hypot(p.x - mood.origin.x, p.z - mood.origin.y);
    v.mood(color, clock.now + d / mood.speed);
  }
}

/** Exposure, bloom and environment follow how lit the room is and whether it is a party. */
function updateLook(instant = false): void {
  let lit = 0;
  let lights = 0;
  let party = false;
  for (const d of devices) {
    const s = store.get(d.entity_id);
    if (d.kind === 'light') {
      lights++;
      if (s?.state === 'on') lit += Math.min(1, Number(s.attributes['brightness'] ?? 255) / 255);
    }
    if (d.kind === 'light_strip' && s?.state === 'on') {
      const e = String(s.attributes['effect'] ?? 'none').toLowerCase();
      if (e && e !== 'none' && e !== 'solid') party = true;
    }
  }
  const L = lights ? lit / lights : 0;
  const garage = warehouse?.garage?.target ?? 0;
  const targets = {
    exposure: 1.05 + (1 - L) * 0.45 - garage * 0.05,
    bloom: party ? 1.6 : L < 0.1 ? 1.15 : 0.85,
    env: 0.12 + 0.22 * L + 0.15 * garage,
  };
  for (const k of ['exposure', 'bloom', 'env'] as const) {
    if (instant) look[k].snap(targets[k]);
    else look[k].set(targets[k], 1.0);
  }
}

store.onChange((entityId) => {
  for (const v of views) if (v.entities.includes(entityId)) v.update(store);
  updateLook();
});

// --- Picking --------------------------------------------------------------------
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
let downAt: { x: number; y: number } | undefined;
renderer.gl.domElement.addEventListener('pointerdown', (e) => {
  downAt = { x: e.clientX, y: e.clientY };
  rig.noteInteraction();
});
renderer.gl.domElement.addEventListener('pointerup', (e) => {
  if (!downAt || Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 6) return;
  pointer.set((e.clientX / window.innerWidth) * 2 - 1, -(e.clientY / window.innerHeight) * 2 + 1);
  raycaster.setFromCamera(pointer, camera);
  raycaster.layers.set(0);

  if (mode === 'edit' && placingId && warehouse) {
    const hit = raycaster.intersectObject(warehouse.floor, true)[0];
    const view = views.find((v) => v.device.id === placingId);
    if (hit && view) {
      view.root.position.set(hit.point.x, view.root.position.y, hit.point.z);
      const position = toLayout(view.root.position);
      view.device.position = position;
      send({ type: 'placed', deviceId: placingId, position });
      placingId = undefined;
      anchorsDirty = true;
    }
    return;
  }

  const hits = raycaster.intersectObjects(views.map((v) => v.root), true);
  for (const h of hits) {
    const id = h.object.userData.deviceId as string | undefined;
    const view = id ? views.find((v) => v.device.id === id) : undefined;
    if (view) {
      send({ type: 'tap', deviceId: view.device.id, entityId: view.device.entity_id });
      return;
    }
  }
});

function select(id: string | null): void {
  selectedId = id;
  for (const v of views) v.setSelected(v.device.id === id);
}

function focusOn(deviceId: string, instant = false): void {
  const v = views.find((x) => x.device.id === deviceId);
  if (!v) return;
  rig.focus(v.root.getWorldPosition(new THREE.Vector3()), instant, approachFor(v.device));
  select(deviceId);
}

/** Side to look at a device from: where it faces, or the room side of the wall it is on. */
function approachFor(d: Device): THREE.Vector3 | undefined {
  if (d.facing) return new THREE.Vector3(d.facing[0], 0, -d.facing[1]);
  const [x, , z] = d.position;
  const { width: W, length: L } = layout.building;
  const walls: [number, THREE.Vector3][] = [
    [x, new THREE.Vector3(1, 0, 0)],
    [W - x, new THREE.Vector3(-1, 0, 0)],
    [z, new THREE.Vector3(0, 0, -1)],
    [L - z, new THREE.Vector3(0, 0, 1)],
  ];
  const [dist, n] = walls.reduce((a, b) => (b[0] < a[0] ? b : a));
  if (dist < 0.6) return n;
  // Otherwise look from the middle of the device's zone (the couch side for the TV stand strip).
  const zone = layout.zones.find((zz) => zz.id === d.zone);
  if (!zone) return undefined;
  const c = P((zone.rect[0] + zone.rect[2]) / 2, 0, (zone.rect[1] + zone.rect[3]) / 2);
  const v = c.sub(P(x, 0, z));
  return v.length() > 0.5 ? v : undefined;
}

// --- Bridge -----------------------------------------------------------------------
function applyOverrides(list: Device[], overrides?: Record<string, string>): Device[] {
  if (!overrides) return list;
  return list.map((d) => (overrides[d.id] ? { ...d, entity_id: overrides[d.id] } : d));
}

function handle(msg: Inbound): void {
  switch (msg.type) {
    case 'init': {
      // The model is built from the bundled layout; a pushed layout updates the camera bounds only.
      if (msg.layout) {
        layout = msg.layout;
        rig.setLayout(layout);
      }
      const nextDevices = applyOverrides(msg.devices?.devices ?? devices, msg.entityOverrides);
      if (msg.states) store.setMany(msg.states);
      buildDevices(nextDevices);
      anchorsDirty = true;
      break;
    }
    case 'states':
      store.setMany(msg.states);
      break;
    case 'state':
      store.set(msg.state);
      break;
    case 'mode':
      mode = msg.mode;
      placingId = undefined;
      document.body.classList.toggle('edit-mode', mode === 'edit');
      break;
    case 'place':
      placingId = msg.deviceId;
      break;
    case 'focus':
      focusOn(msg.deviceId);
      break;
    case 'camera':
      rig.goPreset(msg.preset);
      break;
    case 'select':
      select(msg.deviceId);
      break;
    case 'mood': {
      const [r, g, b] = msg.color;
      playMood(new THREE.Color().setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace));
      break;
    }
    case 'layer':
      security = msg.security;
      break;
    case 'tab':
      tab = msg.tab; // emphasis per tab is a Round 2 item
      document.body.dataset.tab = tab;
      break;
  }
}
listen(handle);

// --- Frame ------------------------------------------------------------------------
let anchorsDirty = true;
let lastAnchors = 0;
const lastCam = new THREE.Matrix4();

function frame(): void {
  const now = clock.now;
  const dt = clock.dt;
  if (warehouse) {
    for (const v of views) v.tick(now, dt);
    for (const c of cars) c.update(now);
    warehouse.garage?.update(camera, now);

    // CO haze rises layer by layer.
    const hl = haze.level;
    haze.layers.forEach((m, i) => {
      const k = hl.value(now - i * 0.35);
      m.visible = k > 0.001;
      m.material.uniforms.uTime.value = now;
      m.material.uniforms.uOpacity.value = k * (hazards ? 0.34 : 0.22) * (1 - i * 0.16);
      m.material.uniforms.uColor.value.copy(haze.color);
    });

    // Mood wave.
    if (mood.mesh) {
      const t = now - mood.t0;
      const on = t >= 0 && t < 2.2;
      mood.mesh.visible = on;
      if (on) {
        const u = mood.mesh.material.uniforms;
        u.uOrigin.value.copy(mood.origin);
        u.uRadius.value = t * mood.speed;
        u.uFade.value = 1 - smooth((t - 1.5) / 0.7);
        u.uColor.value.copy(mood.color);
      }
    }

    const w = warm.value(now);
    hemi.color.setRGB(0.62, 0.69, 1).lerp(new THREE.Color(1, 0.62, 0.42), w * 0.6);
    hemi.intensity = 0.16 + 0.1 * w;
    renderer.exposure = look.exposure.value(now);
    renderer.bloom.intensity = look.bloom.value(now);
    scene.environmentIntensity = look.env.value(now);
  }
  rig.update(now, dt);
  warehouse?.updateFades(camera);
  renderer.render(dt);
  if (!SHOTS) labels.render(scene, camera);
  sendAnchors();
}

function sendAnchors(): void {
  if (!isNative() || !views.length) return;
  camera.updateMatrixWorld();
  const moved = !lastCam.equals(camera.matrixWorld);
  if (!moved && !anchorsDirty) return;
  const t = performance.now();
  if (t - lastAnchors < 1000 / 30) return;
  lastAnchors = t;
  lastCam.copy(camera.matrixWorld);
  anchorsDirty = false;
  const w = window.innerWidth;
  const h = window.innerHeight;
  const v = new THREE.Vector3();
  const anchors: Record<string, [number, number, boolean]> = {};
  for (const view of views) {
    view.root.getWorldPosition(v);
    const inFront = v.clone().applyMatrix4(camera.matrixWorldInverse).z < 0;
    v.project(camera);
    const x = ((v.x + 1) / 2) * w;
    const y = ((1 - v.y) / 2) * h;
    anchors[view.device.id] = [Math.round(x * 10) / 10, Math.round(y * 10) / 10, inFront && x >= 0 && x <= w && y >= 0 && y <= h];
  }
  send({ type: 'anchors', anchors });
}

function loop(): void {
  requestAnimationFrame(loop);
  clock.tick();
  frame();
}

window.addEventListener('resize', () => {
  renderer.resize();
  labels.setSize(window.innerWidth, window.innerHeight);
  rig.refit();
  anchorsDirty = true;
});

// --- Debug hooks (window.__twin.debug) ------------------------------------------------
function setScenario(name: Scenario): void {
  mood.t0 = -1e9; // a scenario replaces any mood in flight
  store.setMany(scenarioStates(name, devices));
}

const ready = load().then(() => {
  if (!isNative()) {
    setScenario('idle');
    if (!SHOTS) {
      startMock(store, devices, {
        scenario: setScenario,
        camera: (p) => rig.goPreset(p),
        mood: (c) => playMood(c),
        select: (id) => (id ? focusOn(id) : select(null)),
      });
    }
  }
  updateLook(true);
  send({ type: 'ready', version: BRIDGE_VERSION });
});

const debug = {
  ready,
  stats: () => renderer.stats(),
  frameFits: () => rig.frameFits(),
  projectedBounds: () => rig.projectedBounds(),
  setTime: (s: number) => clock.setTime(s),
  pause: () => clock.pause(),
  resume: () => clock.resume(),
  /** Advance the clock by dt seconds and render one frame (recordings). */
  step: (dt: number) => {
    clock.step(dt);
    frame();
  },
  /** Render one frame at the current time. */
  render: () => {
    clock.dt = 0;
    frame();
  },
  setState: (name: Scenario) => {
    if (!SCENARIOS.includes(name)) throw new Error(`unknown state ${name}; use ${SCENARIOS.join(', ')}`);
    setScenario(name);
    updateLook(true);
  },
  camera: (preset: Parameters<CameraRig['goPreset']>[0], instant = true) => {
    rig.goPreset(preset, instant);
    warehouse?.updateFades(camera, instant);
  },
  focus: (id: string, instant = false) => focusOn(id, instant),
  select,
  mood: (rgb: [number, number, number]) => handle({ type: 'mood', name: 'debug', color: rgb }),
  send: (msg: Inbound) => handle(msg),
  snapGarage: () => warehouse?.garage?.snap(warehouse.garage.target),
  forceIdle: () => rig.forceIdle(),
  cars: () => cars,
  scenarios: SCENARIOS,
};
(window as unknown as { __twin: { debug: typeof debug } }).__twin = { debug };

if (SHOTS) clock.pause();
loop();

// --- Helpers -----------------------------------------------------------------------
function backgroundTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = 16;
  c.height = 512;
  const g = c.getContext('2d')!;
  const grad = g.createLinearGradient(0, 0, 0, 512);
  grad.addColorStop(0, '#0c1322');
  grad.addColorStop(0.55, '#080c17');
  grad.addColorStop(1, '#04060b');
  g.fillStyle = grad;
  g.fillRect(0, 0, 16, 512);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function ground(): THREE.Object3D {
  const { width: W, length: L } = layout.building;
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(80, 80),
    new THREE.MeshBasicMaterial({ map: radialTexture(), color: 0x1a2540, transparent: true, depthWrite: false }),
  );
  m.rotation.x = -Math.PI / 2;
  m.position.copy(P(W / 2, -0.02, L / 2));
  m.renderOrder = -1;
  m.name = 'ground';
  return m;
}
