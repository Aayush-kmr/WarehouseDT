import * as THREE from 'three';
import { CSS2DObject, CSS2DRenderer } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import { RectAreaLightUniformsLib } from 'three/examples/jsm/lights/RectAreaLightUniformsLib.js';
import bundledLayout from '../../contracts/layout.json';
import bundledDevices from '../../contracts/devices.json';
import type { Device, DeviceFile, Layout } from './types';
import { StateStore } from './state';
import { BRIDGE_VERSION, DRAG_MODES, EGGS, isNative, listen, send as bridgeSend, TABS, type EggName, type Inbound, type Outbound, type Tab } from './bridge';
import { clock, ColorFade, easeInOut, Fade, smooth } from './clock';
import { Renderer, type Shed } from './render';
import { pickQuality } from './quality';
import { startPerfHud } from './perf';
import { BandCamera, CameraRig, FOV, type Intent } from './camera';
import { Look } from './look';
import { loadEnvironment, loadGLTF } from './scene/assets';
import { setupWarehouse, type Warehouse } from './scene/warehouse';
import { buildCars, LampHalos, mergeContactShadows, RevFx, type CarRig } from './scene/cars';
import { CO_COLORS, createDeviceView, type AirLevel, type DeviceView, type Env } from './scene/devices';
import { hazeMaterial, lightPool, moodWaveMaterial, VIEWPORT } from './scene/fx';
import { REFLECT_LAYER, SHADOW_LAYER } from './scene/reflection';
import { freeze, P, toLayout } from './scene/coords';
import { SCENARIOS, scenarioStates, type Scenario } from './scenarios';
import { moodPalette, startMock } from './mock';
import { Eggs } from './eggs';
import { buildSurroundings, type Surroundings } from './scene/surroundings';
import bundledPeople from '../../contracts/people.json';
import type { Avatar } from './people/avatars';
import { BODY_STYLES, type BodyStyle } from './people/bodies';
import { People } from './people/people';
import type { PeopleFile } from './people/brain';
import { consoleOn, isOn } from './state';

const params = new URLSearchParams(location.search);
const SHOTS = params.has('shots');
const MAX_LIGHTS = 6;
const MAX_SHADOWS = 2;
const PIN_HEIGHT = 0.9; // design 2.3: pins float 0.9 m above the device anchor

// --- Renderer, scene, camera --------------------------------------------------
const app = document.getElementById('app')!;
const scene = new THREE.Scene();
scene.background = backgroundTexture();
scene.fog = new THREE.Fog(0x0b0f1a, 25, 60);
const camera = new BandCamera(FOV, window.innerWidth / window.innerHeight, 0.1, 300);
camera.layers.enable(REFLECT_LAYER);
const quality = pickQuality(params);
const renderer = new Renderer(app, scene, camera, quality, {
  // Shots pass their pixel ratio; `dpr` also pins it on a device (perf experiments).
  dpr: Number(params.get('dpr')) || undefined,
  adaptive: !SHOTS,
});
if (quality.lights === 'all') RectAreaLightUniformsLib.init();

const labels = new CSS2DRenderer();
labels.setSize(window.innerWidth, window.innerHeight);
labels.domElement.className = 'labels';
if (!SHOTS) app.appendChild(labels.domElement);

const rig = new CameraRig(camera, renderer.gl.domElement);
rig.setLayout(bundledLayout as unknown as Layout);

/** Every outbound message goes through here (tests read `__twin.debug.sent`). */
const sent: Outbound[] = [];
function send(msg: Outbound): void {
  if (msg.type !== 'anchors') {
    sent.push(msg);
    if (sent.length > 400) sent.shift();
  }
  bridgeSend(msg);
}

// Baseline lighting (design 5.1): cool ambient and one soft key from the front-left above.
const hemi = new THREE.HemisphereLight(0xc9d6ff, 0x2a1d14, 0.2);
hemi.layers.enable(REFLECT_LAYER);
const key = new THREE.DirectionalLight(0xfff1e0, 0.35);
key.position.set(-10, 14, 9);
key.layers.enable(REFLECT_LAYER);
scene.add(hemi, key, key.target);
key.target.position.copy(P(6, 0, 9));

// Moods tab: two colored lights orbiting the man cave (always in the scene, so no shader recompiles).
// The phone tier fakes them with two soft floor pools that drift the same way.
const orbit = quality.lights === 'all' ? [new THREE.PointLight(0xffffff, 0, 9, 1.6), new THREE.PointLight(0xffffff, 0, 9, 1.6)] : [];
const orbitPools = quality.lights === 'all' ? [] : [lightPool(4.6, 4.6), lightPool(4.6, 4.6)];
for (const l of orbit) {
  l.layers.enable(REFLECT_LAYER);
  scene.add(l);
}
for (const p of orbitPools) {
  p.position.y = 0.018;
  p.visible = false;
  scene.add(p);
}

// --- World state ----------------------------------------------------------------
const store = new StateStore();
let layout = bundledLayout as unknown as Layout; // validated by npm run check:contracts
let devices = (bundledDevices as unknown as DeviceFile).devices;
let warehouse: Warehouse | undefined;
let cars: CarRig[] = [];
let halos: LampHalos | undefined;
let revFx: RevFx | undefined;
let surroundings: Surroundings | undefined;
let views: DeviceView[] = [];
let avatars: Avatar[] = [];
let people: People | undefined;
/** Last mood scene (design 11.3: party mood means dancing). */
let moodName = '';
/** Time of day for the people (mock panel and scripts); undefined uses the local clock. */
let hourOverride: number | undefined;
let shotCam: { pos: THREE.Vector3; target: THREE.Vector3; fov: number } | undefined;
const peopleFile = bundledPeople as unknown as PeopleFile;
const viewsRoot = new THREE.Group();
viewsRoot.name = 'devices';
let mode: 'view' | 'edit' = 'view';
let placingId: string | undefined;
let selectedId: string | null = null;
let security = true;
let reduceMotion = false;
let online = true;
let lightsUsed = 0;
let shadowsUsed = 0;
const fixtureHome = new Map<string, { parent: THREE.Object3D; matrix: THREE.Matrix4 }>();
const look = new Look();
const eggs = new Eggs({
  send,
  reduceMotion: () => reduceMotion,
  layout: () => layout,
  rig,
  look,
  cars: () => cars,
  views: () => views,
  tiltShift(amount, focusY) {
    renderer.tiltShift.u('uAmount').value = amount;
    renderer.tiltShift.u('uFocus').value = focusY;
  },
});
scene.add(eggs.ground);

// Scene-wide moods driven by device states.
const haze = {
  alert: new Fade(0), // warn or danger: haze on every tab
  opacity: new Fade(0.06),
  color: new ColorFade(),
  level: 'unknown' as AirLevel,
  layers: [] as THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>[],
};
haze.color.set(CO_COLORS.good.clone(), 0);
const warm = new Fade(0);
const brightness = { exposure: new Fade(1), env: new Fade(0.3) };
const mood = {
  t0: -1e9,
  c1: new THREE.Color(),
  c2: new THREE.Color(),
  origin: new THREE.Vector2(),
  far: 15,
  flat: false,
  active: new Fade(0),
  mesh: undefined as THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial> | undefined,
};
const MOOD_WAVE_S = 1.2; // motion 23
const MOOD_FADE_REDUCED_S = 0.4;
let lastWelcome = -1e9;

const env: Env = {
  get layout() {
    return layout;
  },
  previewGarage(f) {
    warehouse?.garage?.preview(f);
  },
  setGarage(target, stateChange, reported) {
    const g = warehouse?.garage;
    if (!g) return;
    const startsOpening = stateChange === 'opening' || (target > g.target && g.value() < 0.05);
    if (startsOpening && clock.now - lastWelcome > 1.5) {
      lastWelcome = clock.now;
      for (const c of cars) c.blink('welcome');
    }
    if (stateChange) g.moving.set(stateChange === 'opening' || stateChange === 'closing');
    if (reduceMotion && target !== g.target) {
      // 4.2: the door still updates, with a 0.3 s cross-fade between positions.
      requestCut(() => g.snap(target), 0.3);
      g.setTarget(target, reported);
    } else g.setTarget(target, reported);
  },
  setHeating(on) {
    warm.set(on ? 1 : 0, 1.0);
  },
  setAirQuality(level: AirLevel) {
    haze.level = level;
    const alert = level === 'moderate' || level === 'poor';
    haze.alert.set(alert ? 1 : 0, 1.0);
    haze.opacity.set(level === 'poor' ? 0.24 : level === 'moderate' ? 0.14 : 0.06, 1.0);
    haze.color.set(CO_COLORS[level].clone(), 1.0);
    for (const c of cars) c.setHazard(alert);
  },
  allocLight(make, wantsShadow) {
    if (lightsUsed >= MAX_LIGHTS) return undefined;
    const l = make();
    // Phone tier: only the fixtures' spot lights are real; area and point light glow is emissive and pools.
    if (quality.lights === 'few' && !(l as unknown as THREE.SpotLight).isSpotLight) {
      l.dispose();
      return undefined;
    }
    lightsUsed++;
    l.castShadow = quality.shadows && wantsShadow && shadowsUsed < MAX_SHADOWS;
    if (l.castShadow) {
      shadowsUsed++;
      (l as unknown as THREE.SpotLight).shadow.camera.layers.set(SHADOW_LAYER);
    }
    l.layers.enable(REFLECT_LAYER);
    return l;
  },
  bloom(obj) {
    renderer.addBloom(obj);
    obj.layers.enable(REFLECT_LAYER);
  },
  security: () => security,
  cameraPosition: () => camera.position,
  reduceMotion: () => reduceMotion,
  coneAmount: look.coneAmount,
};

// --- Build ------------------------------------------------------------------------
async function load(): Promise<void> {
  // Everything loads in parallel; cars only wait for the warehouse when they need a placeholder.
  const gltfP = loadGLTF(renderer.gl, './models/warehouse.glb');
  let resolvePh!: (m: Map<string, THREE.Object3D>) => void;
  const placeholders = new Promise<Map<string, THREE.Object3D>>((r) => (resolvePh = r));
  const carsP = buildCars(renderer.gl, layout, placeholders, (m) => send({ type: 'log', level: 'warn', message: m }), {
    lod: quality.carLod,
    // Proxies only draw into shadow maps and the floor reflection.
    proxies: quality.shadows || quality.reflection,
  });
  const [envMap, gltf] = await Promise.all([loadEnvironment(renderer.gl), gltfP]);
  scene.environment = envMap;
  warehouse = setupWarehouse(gltf, layout);
  resolvePh(warehouse.placeholders);
  scene.add(warehouse.root, viewsRoot);
  // The lot around the building stays on the canvas (it doesn't lift with the toy diorama).
  surroundings = buildSurroundings(layout);
  eggs.ground.add(surroundings.root);
  renderer.addBloom(surroundings.glow);
  renderer.detail = surroundings.detail;
  // Per-frame CPU: the shell, furniture and the lot never move (the couch bounce is in its shader).
  freeze(surroundings.root);
  for (const n of ['floor', 'wall_front', 'wall_back', 'wall_left', 'wall_right', 'roof', 'bathroom', 'static_man_cave', 'static_decor', 'decor_glow']) {
    const o = warehouse.root.getObjectByName(n);
    if (o) freeze(o);
  }
  // Egg shader patches go on before the Look patches and before anything compiles.
  eggs.build(warehouse.root, scene);
  look.buildDisco(renderer.gl);
  if (quality.reflection) renderer.reflection.attach(warehouse.floor);
  for (const g of warehouse.glows) env.bloom(g);
  for (const [id, f] of warehouse.fixtures) fixtureHome.set(id, { parent: f.parent!, matrix: f.matrix.clone() });
  if (warehouse.garage) {
    scene.add(warehouse.garage.group);
    const daylight = env.allocLight(() => new THREE.RectAreaLight(0xcfe0ff, 0, 1, 1), false);
    if (daylight) warehouse.garage.setLight(daylight as THREE.RectAreaLight);
  }
  cars = await carsP;
  for (const c of cars) {
    scene.add(c.root);
    freeze(c.root, (o) => (o as THREE.Mesh).isMesh); // only the squat pivot moves
    for (const m of c.lightMeshes) renderer.addBloom(m);
    c.setLights(0, 0);
    c.reduceMotion = reduceMotion;
  }
  // People (design 11): the avatars, their brain and paths. Everyone starts away until the app says otherwise.
  const style = (BODY_STYLES.find((st) => st === params.get('avatar')) ?? 'minifig') as BodyStyle;
  people = new People(
    {
      layout,
      file: peopleFile,
      personActivity: (id, activity, spot, withId) => send({ type: 'personActivity', id, activity, spot, ...(withId ? { with: withId } : {}) }),
      reduceMotion: () => reduceMotion,
    },
    style,
  );
  avatars = people.avatars;
  // In the floor reflection (full tier); no shadow passes (the marker disc grounds them, and it keeps draw calls in budget).
  for (const a of avatars) a.mesh.layers.enable(REFLECT_LAYER);
  scene.add(people.root);
  people.setWorld(houseWorld());
  people.update(clock.now);
  halos = new LampHalos(cars);
  scene.add(halos.mesh, halos.floor);
  const shadows = mergeContactShadows(cars);
  if (shadows) scene.add(shadows);
  revFx = new RevFx(cars);
  scene.add(revFx.smoke, revFx.flame);
  buildHaze();
  buildMoodWave();
  buildDevices(devices);
  look.patchTree(scene);
  rig.setLayout(layout);
  rig.goPreset('overview', true);
  // Compile and draw every program once before the first frame, so none of them is a long frame later.
  await renderer.compile(scene).catch(() => undefined);
  frame(); // same task as the warm draws: this is the frame the browser presents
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
      for (const c of [...o.children]) if (c.name === 'rim' || c.name === 'outline') o.remove(c);
    });
  }
  viewsRoot.traverse((o) => {
    if (o instanceof CSS2DObject) o.element.remove();
  });
  viewsRoot.clear();
  lightsUsed = warehouse.garage && quality.lights === 'all' ? 1 : 0;
  shadowsUsed = 0;
  devices = next;
  views = devices.map((d) => createDeviceView(d, env, viewsRoot, warehouse!.fixtures.get(d.id), warehouse!.anchors.get(d.id)));
  for (const v of views) {
    v.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && !Array.isArray(m.material)) look.patch(m.material, v.self);
    });
    v.update(store);
  }
  if (selectedId) views.find((v) => v.device.id === selectedId)?.setSelected(true);
  updateBrightness(true);
  anchorsDirty = true;
}

function buildHaze(): void {
  // Design 5.2: a 0.6 m tall volume over the floor, as four stacked layers.
  const { width: W, length: L } = layout.building;
  [0.04, 0.22, 0.4, 0.58].forEach((y, i) => {
    const mat = hazeMaterial(i + 1);
    mat.uniforms.uSize.value.set(W, L);
    const m = new THREE.Mesh(new THREE.PlaneGeometry(W - 0.2, L - 0.2), mat);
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
  const c = caveCenter();
  mood.origin.set(c.x, c.z);
  mood.far = Math.max(...[P(0, 0, 0), P(W, 0, 0), P(0, 0, L), P(W, 0, L)].map((p) => Math.hypot(p.x - c.x, p.z - c.z)));
  scene.add(m);
}

function caveCenter(): THREE.Vector3 {
  const { width: W, length: L } = layout.building;
  const cave = layout.zones.find((z) => z.id === 'man_cave')?.rect ?? [W * 0.75, 0, W, L * 0.25];
  return P((cave[0] + cave[2]) / 2, 0, (cave[1] + cave[3]) / 2);
}

/** Motion 23: a light wave from the man cave outward over 1.2 s; devices change as it passes them. */
function playMood(name: string, color: THREE.Color): void {
  const [c1, c2] = moodPalette(name, color);
  mood.c1.copy(c1);
  mood.c2.copy(c2);
  mood.t0 = clock.now;
  mood.flat = reduceMotion;
  const none = /^(none|off|)$/i.test(name.trim());
  mood.active.set(none ? 0 : 1, 0.6, clock.now, easeInOut);
  if (none) return;
  for (const v of views) {
    if (!v.mood) continue;
    if (reduceMotion) {
      v.mood(c1, clock.now, MOOD_FADE_REDUCED_S);
      continue;
    }
    const p = v.root.getWorldPosition(new THREE.Vector3());
    const d = Math.hypot(p.x - mood.origin.x, p.z - mood.origin.y);
    v.mood(d < 4 ? c1 : c2.clone().lerp(c1, 0.5), clock.now + waveTime(d / mood.far) * MOOD_WAVE_S, 0.35);
  }
}

/** Inverse of the wave's ease: when (0..1) the front reaches fraction `f` of the way out. */
function waveTime(f: number): number {
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 24; i++) {
    const m = (lo + hi) / 2;
    if (easeInOut(m) < f) lo = m;
    else hi = m;
  }
  return (lo + hi) / 2;
}

/** Exposure and environment follow how lit the room is. */
function updateBrightness(instant = false): void {
  let lit = 0;
  let lights = 0;
  for (const d of devices) {
    const s = store.get(d.entity_id);
    if (d.kind === 'light') {
      lights++;
      if (s?.state === 'on') lit += Math.min(1, Number(s.attributes['brightness'] ?? 255) / 255);
    }
  }
  const L = lights ? lit / lights : 0;
  const garage = warehouse?.garage?.target ?? 0;
  const targets = { exposure: 1.1 + (1 - L) * 0.4 - garage * 0.05, env: 0.3 + 0.25 * L + 0.15 * garage };
  for (const k of ['exposure', 'env'] as const) {
    if (instant) brightness[k].snap(targets[k]);
    else brightness[k].set(targets[k], 1.0);
  }
}

let garageWas = '';
store.onChange((entityId) => {
  clock.wake();
  const garage = devices.find((d) => d.kind === 'garage_door');
  if (garage && entityId === garage.entity_id) {
    const st = store.get(entityId)?.state ?? '';
    if (st === 'opening' && garageWas !== 'opening' && garageWas !== '') people?.garageOpening();
    garageWas = st;
  }
  if (!online) return; // offline: device lights hold their last state (design 5.3)
  for (const v of views) {
    if (!v.entities.includes(entityId)) continue;
    v.update(store); // a real state replaces any preview (9.5)
    if (v.device.kind === 'tv') for (const sb of views) if (sb.device.kind === 'soundbar') sb.preview?.(null, store);
  }
  updateBrightness();
});

/** What the house is doing, for the people's brain (design 11.3). */
function houseWorld() {
  const ps5 = store.get(devices.find((d) => d.kind === 'game_console')?.entity_id);
  const tv = store.get(devices.find((d) => d.kind === 'tv')?.entity_id);
  const title = ps5?.attributes['media_title'];
  const d = new Date();
  return {
    ps5: consoleOn(ps5),
    ps5Title: consoleOn(ps5) && typeof title === 'string' && title ? title : undefined,
    tv: isOn(tv),
    party: moodName === 'party',
    hour: hourOverride ?? d.getHours() + d.getMinutes() / 60,
  };
}

/** Design 9.5: show a control's result before Home Assistant confirms it. Visual only. */
function preview(msg: Extract<Inbound, { type: 'preview' }>): void {
  const v = views.find((x) => x.device.id === msg.deviceId);
  if (!v) return;
  const attrs = msg.clear ? null : msg.attributes && typeof msg.attributes === 'object' ? msg.attributes : undefined;
  if (attrs === undefined) return;
  v.preview?.(attrs, store);
  // TV volume shows on the soundbar line.
  if (v.device.kind === 'tv' && (attrs === null || 'volume_level' in attrs)) for (const sb of views) if (sb.device.kind === 'soundbar') sb.preview?.(attrs, store);
}

// --- Picking ----------------------------------------------------------------------
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();

/** A quick tap (the gesture layer filters out drags, long presses and play). */
rig.onTap = (x, y) => {
  if (eggs.dioramaUp) return eggs.dioramaLand(); // 9.6: tap anywhere drops the toy back
  setPointer(x, y);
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
  // People first (they stand in front of devices); a tap elsewhere clears the name tag.
  const person = people?.pick(raycaster.ray);
  people?.select(person ?? null);
  if (person) {
    send({ type: 'personTap', id: person });
    return;
  }
  const view = deviceAt();
  if (view) {
    send({ type: 'tap', deviceId: view.device.id, entityId: view.device.entity_id });
    return;
  }
  const car = carAt();
  if (car && mode === 'view') eggs.carTap(car);
};

function deviceAt(): DeviceView | undefined {
  for (const h of raycaster.intersectObjects(views.map((v) => v.root), true)) {
    if (!h.object.userData.pick) continue;
    const id = h.object.userData.deviceId as string | undefined;
    const view = id ? views.find((v) => v.device.id === id) : undefined;
    if (view) return view;
  }
  return undefined;
}

/** The car under the pointer, unless a device or wall is in front of it. */
function carAt(): CarRig | undefined {
  const hit = raycaster.intersectObjects(cars.map((c) => c.root), true).find((h) => (h.object as THREE.Mesh).isMesh && h.object.name !== 'contact_shadow');
  if (!hit) return undefined;
  return cars.find((c) => {
    let o: THREE.Object3D | null = hit.object;
    while (o && o !== c.root) o = o.parent;
    return !!o;
  });
}

/** 9.6 comfy couch: long press on the couch (velvet seats, its cushions and plinth). */
rig.onLongPress = (x, y) => {
  if (!warehouse || eggs.dioramaUp || mode === 'edit') return;
  setPointer(x, y);
  // Long-press an avatar: the app shows the activity picker (only for the signed-in person's own).
  const person = people?.pick(raycaster.ray);
  if (person) {
    send({ type: 'personLongPress', id: person });
    return;
  }
  const statics = ['static_man_cave', 'static_decor'].map((n) => warehouse!.root.getObjectByName(n)).filter((o): o is THREE.Object3D => !!o);
  const hit = raycaster.intersectObjects(statics, true)[0];
  const mat = (hit?.object as THREE.Mesh | undefined)?.material as THREE.Material | undefined;
  if (!hit || !mat || !/^(velvet|couch_base|soft_fabric)/.test(mat.name)) return;
  const couch = layout.furniture.find((f) => f.type === 'u_couch')?.rect;
  const [lx, , lz] = toLayout(hit.point);
  if (!couch || (lx > couch[0] - 0.3 && lx < couch[2] + 0.1 && lz > couch[1] - 0.1 && lz < couch[3] + 0.1)) eggs.couch();
};

rig.onHaptic = (style) => send({ type: 'haptic', style });
rig.onMoved = (moved) => send({ type: 'cameraMoved', moved });
rig.onDioramaHold = () => eggs.dioramaLift();
rig.onDioramaPinchIn = () => eggs.dioramaLand();

function setPointer(x: number, y: number): void {
  pointer.set((x / window.innerWidth) * 2 - 1, -(y / window.innerHeight) * 2 + 1);
  raycaster.setFromCamera(pointer, camera);
  raycaster.layers.set(0);
}

/** Double tap (9.3): a zone frames it; empty floor (or the background) goes back to the tab's default.
 * A double tap on a car is left alone: three taps rev it. */
rig.onDoubleTap = (x, y) => {
  if (!warehouse || eggs.dioramaUp) return;
  setPointer(x, y);
  if (carAt()) return;
  const hit = raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), new THREE.Vector3());
  const [lx, , lz] = hit ? toLayout(hit) : [NaN, 0, NaN];
  const inside = (r: number[]) => lx >= r[0] && lx <= r[2] && lz >= r[1] && lz <= r[3];
  const zones = layout.zones.filter((z) => z.style !== 'none' && inside(z.rect));
  if (zones.length) {
    const r = zones[0].rect;
    const h = zones[0].wallHeight ?? 2.2;
    rig.frameBox(new THREE.Box3().setFromPoints([P(r[0], 0, r[1]), P(r[2], h, r[3])]));
  } else rig.recenter();
  send({ type: 'haptic', style: 'light' });
};

function select(id: string | null, fly = true): void {
  const had = selectedId;
  selectedId = id;
  for (const v of views) v.setSelected(v.device.id === id);
  look.setSelected(!!id);
  if (!fly) return;
  if (id) focusOn(id);
  else if (had) rig.unfocus();
}

function focusOn(deviceId: string, instant = false): void {
  const v = views.find((x) => x.device.id === deviceId);
  if (!v) return;
  const frame = focusFrame(v);
  const { center, extent, approach } = frame;
  const base = frame.az !== undefined ? { az: frame.az, el: frame.el! } : rig.focusAngles(approach);
  const dist = rig.deviceDistance(extent);
  // Try the natural side first, then swing around until nothing big (a car, the couch) is in the way.
  const DEG = Math.PI / 180;
  let pick = base;
  search: for (const el of [base.el, 50 * DEG]) {
    for (const off of [0, 30, -30, 55, -55, 80, -80]) {
      const az = base.az + off * DEG;
      if (!occluded(center, az, el, dist)) {
        pick = { az, el };
        break search;
      }
    }
  }
  rig.focus(center, extent, pick.az, pick.el, instant);
  if (selectedId !== deviceId) select(deviceId, false);
}

/** What a fly-to frames for a device: its fixture's middle and size, with special cases. */
function focusFrame(v: DeviceView): { center: THREE.Vector3; extent: number; approach?: THREE.Vector3; az?: number; el?: number } {
  const d = v.device;
  if (d.kind === 'garage_door' && warehouse?.garage) {
    // From inside, over the front bays, like the garage preset; the door's height sets the size.
    const door = layout.openings.find((o) => o.id === 'garage_door');
    return { center: warehouse.garage.center.clone(), extent: (door?.height ?? 4) + 1, az: (165 * Math.PI) / 180, el: (20 * Math.PI) / 180 };
  }
  if (d.kind === 'camera') {
    // Show the view frustum from the side: its middle, about 5.5 m deep.
    const f = d.facing ?? [0, 1];
    const dir = new THREE.Vector3(f[0], 0, -f[1]).normalize();
    const pos = v.root.getWorldPosition(new THREE.Vector3());
    const center = pos.clone().addScaledVector(dir, 2.4).setY(Math.max(1.2, pos.y - 1.6));
    const side = new THREE.Vector3(-dir.z, 0, dir.x);
    const mid = P(layout.building.width / 2, 0, layout.building.length / 2);
    if (side.dot(mid.sub(center)) < 0) side.negate();
    return { center, extent: 5.5, approach: side.add(dir.clone().multiplyScalar(-0.4)) };
  }
  const box = new THREE.Box3();
  v.root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh && (m.material as THREE.Material).visible !== false && !/^(rim|outline|pool|hitbox|light_cone)$/.test(m.name) && m.geometry.type !== 'PlaneGeometry') box.expandByObject(m);
  });
  const center = box.isEmpty() ? v.root.getWorldPosition(new THREE.Vector3()) : box.getCenter(new THREE.Vector3());
  return { center, extent: v.extent, approach: approachFor(d) };
}

const occluders: THREE.Object3D[] = [];
const occRay = new THREE.Raycaster();
/** True if a car or big furniture sits between the device and a camera at (az, el, dist). */
function occluded(center: THREE.Vector3, az: number, el: number, dist: number): boolean {
  if (!occluders.length && warehouse) {
    for (const c of cars) c.root.traverse((o) => o.name.endsWith('_proxy') && occluders.push(o));
    for (const n of ['static_man_cave', 'static_decor', 'bathroom']) {
      const o = warehouse.root.getObjectByName(n);
      if (o) occluders.push(o);
    }
  }
  const dir = new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
  occRay.set(center.clone().addScaledVector(dir, 0.35), dir);
  occRay.far = dist;
  occRay.layers.enableAll();
  return occRay.intersectObjects(occluders, true).length > 0;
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
  if (dist < 0.6) return n; // on a wall: seen from the room side (the garage door from inside)
  const zone = layout.zones.find((zz) => zz.id === d.zone);
  if (!zone) return undefined;
  const c = P((zone.rect[0] + zone.rect[2]) / 2, 0, (zone.rect[1] + zone.rect[3]) / 2);
  const v = c.sub(P(x, 0, z));
  return v.length() > 0.5 ? v : undefined;
}

// --- Reduce Motion cuts -------------------------------------------------------------
let pendingCut: { apply: () => void; seconds: number } | undefined;
const dissolve = { t0: -1e9, dur: 0.25 };
function requestCut(apply: () => void, seconds: number): void {
  pendingCut = { apply, seconds };
}
rig.onCut = requestCut;

// --- Bridge -----------------------------------------------------------------------
function applyOverrides(list: Device[], overrides?: Record<string, string>): Device[] {
  if (!overrides) return list;
  return list.map((d) => (overrides[d.id] ? { ...d, entity_id: overrides[d.id] } : d));
}

let initialized = false;
let firstInit = true;
let wantTilt = false;

/** 9.3: ask for tilt while the page is visible and Reduce Motion is off (parallax and the diorama). */
function updateWant(): void {
  const want = initialized && document.visibilityState !== 'hidden' && !reduceMotion;
  if (want === wantTilt) return;
  wantTilt = want;
  send({ type: 'want', tilt: want });
  if (!want) rig.setTilt(0, 0);
}
document.addEventListener('visibilitychange', () => {
  updateWant();
  if (document.visibilityState !== 'hidden') clock.wake();
});

function handle(msg: Inbound): void {
  // Render on demand: every message can change the picture (tilt wakes the camera rig itself, past a dead zone).
  if (msg.type !== 'tilt') clock.wake();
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
      look.patchTree(scene);
      initialized = true;
      anchorsForce = true;
      // 9.7: the first time, start high and wide behind the login card; `camera` dollies down from here.
      if (firstInit) rig.goLogin();
      firstInit = false;
      updateWant();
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
      if (selectedId) select(null, false);
      // `overview` is also Recenter: the current tab's default framing (9.4), and after sign-in the
      // continuous login dolly (9.7).
      if (msg.preset === 'overview') rig.recenter();
      else rig.goPreset(msg.preset);
      break;
    case 'select':
      select(msg.deviceId);
      break;
    case 'mood': {
      moodName = String(msg.name ?? '').trim().toLowerCase();
      const [r, g, b] = Array.isArray(msg.color) ? msg.color : [255, 255, 255];
      playMood(String(msg.name ?? ''), new THREE.Color().setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace));
      break;
    }
    case 'layer':
      security = msg.security;
      break;
    case 'tab':
      if (!TABS.includes(msg.tab)) break;
      look.setTab(msg.tab);
      document.body.dataset.tab = msg.tab;
      // 9.4: each tab glides to its own camera (behind the login card it only remembers the tab).
      if (rig.atLogin) rig.tab = msg.tab;
      else rig.goTab(msg.tab);
      break;
    case 'viewport':
      // 9.2: interactive insets apply at once (every frame of a sheet drag); the last one settles.
      rig.viewport(Math.max(0, Number(msg.insetTop) || 0), Math.max(0, Number(msg.insetBottom) || 0), msg.interactive === true);
      anchorsDirty = true;
      break;
    case 'preview':
      preview(msg);
      break;
    case 'tilt':
      rig.setTilt(Number(msg.pitch), Number(msg.roll));
      break;
    case 'shake':
      eggs.shake();
      break;
    case 'people':
      if (Array.isArray(msg.people)) people?.setPresence(msg.people.filter((p) => p && typeof p.id === 'string'));
      break;
    case 'dragMode':
      if (DRAG_MODES.includes(msg.mode)) rig.dragMode = msg.mode;
      break;
    case 'prefs':
      setReduceMotion(!!msg.reduceMotion);
      break;
    case 'status':
      setOnline(msg.online !== false);
      break;
  }
}
listen(handle);

function setReduceMotion(on: boolean): void {
  reduceMotion = on;
  rig.reduceMotion = on;
  look.reduceMotion = on;
  for (const c of cars) c.reduceMotion = on;
  updateWant();
}

function setOnline(on: boolean, instant = false): void {
  if (on === online) return;
  online = on;
  look.setOnline(on, instant);
  if (on) {
    for (const v of views) v.update(store);
    updateBrightness();
  }
}

// --- Frame ------------------------------------------------------------------------
let anchorsDirty = true;
let anchorsForce = false;
let lastAnchorsAt = -1e9;
const ANCHOR_MS = 1000 / 30;
let lastAnchors: Record<string, [number, number, boolean]> = {};
let shownMs: number | undefined;
let shownSent = false;
const tmpV = new THREE.Vector3();

function frame(): void {
  const now = clock.now;
  const dt = clock.dt;
  const L = look.update(now);
  if (warehouse) {
    for (const v of views) v.tick(now, dt);
    eggs.update(now);
    for (const c of cars) c.update(now);
    if (people) {
      people.setWorld(houseWorld());
      people.update(now);
    }
    halos?.update();
    revFx?.update(now, reduceMotion);
    warehouse.garage?.update(camera, now);

    // Haze: Climate tab at its level's strength; warn or danger on every tab (design 5.2, 5.3).
    const T = haze.opacity.value(now);
    const color = haze.color.value(now);
    haze.layers.forEach((m, i) => {
      const k = Math.max(haze.alert.value(now - i * 0.35), L.w.climate);
      const a = 1 - Math.pow(1 - T * k, 1 / haze.layers.length);
      m.visible = a > 0.001;
      m.material.uniforms.uTime.value = reduceMotion ? 0 : clock.ambient;
      m.material.uniforms.uOpacity.value = a;
      m.material.uniforms.uColor.value.copy(color);
    });

    // Mood wave.
    if (mood.mesh) {
      const t = now - mood.t0;
      const total = mood.flat ? MOOD_FADE_REDUCED_S * 2 : MOOD_WAVE_S + 0.6;
      const on = t >= 0 && t < total;
      mood.mesh.visible = on;
      if (on) {
        const u = mood.mesh.material.uniforms;
        u.uOrigin.value.copy(mood.origin);
        u.uColor.value.copy(mood.c1);
        u.uColor2.value.copy(mood.c2);
        if (mood.flat) {
          u.uFade.value = 0;
          u.uFlat.value = Math.sin(Math.PI * Math.min(1, t / total));
        } else {
          u.uFlat.value = 0;
          u.uRadius.value = (mood.far + 2) * easeInOut(t / MOOD_WAVE_S);
          u.uFade.value = smooth(t / 0.15) * (1 - smooth((t - MOOD_WAVE_S) / 0.6));
        }
      }
    }

    // Moods tab: the active palette drifts around the man cave on a 12 s loop.
    const mk = L.w.moods * mood.active.value(now);
    const c = caveCenter();
    const orbitAt = (i: number) => (reduceMotion ? 0.6 : (clock.ambient / 12) * Math.PI * 2) + i * Math.PI;
    orbit.forEach((l, i) => {
      const a = orbitAt(i);
      l.position.set(c.x + Math.cos(a) * 2.3, 1.7, c.z + Math.sin(a) * 1.8);
      l.color.copy(i ? mood.c2 : mood.c1);
      l.intensity = mk * 14;
    });
    orbitPools.forEach((p, i) => {
      const a = orbitAt(i);
      p.position.set(c.x + Math.cos(a) * 2.3, 0.018, c.z + Math.sin(a) * 1.8);
      p.material.color.copy(i ? mood.c2 : mood.c1).multiplyScalar(mk * 0.55);
      p.visible = mk > 0.001;
    });

    // Lighting: baseline scaled per tab.
    const w = warm.value(now);
    hemi.color.setRGB(0.79, 0.84, 1).lerp(new THREE.Color(1, 0.66, 0.46), w * 0.5);
    hemi.intensity = (0.15 + 0.08 * w) * L.light;
    key.intensity = 0.35 * L.light;
    renderer.exposure = brightness.exposure.value(now);
    renderer.bloomIntensity = L.bloom;
    scene.environmentIntensity = brightness.env.value(now) * L.light;

    // Climate tab heat shimmer over the heater area, while heating.
    const lookFx = renderer.look;
    const heater = views.find((v) => v.heat);
    const shimmer = heater?.heat && !reduceMotion ? heater.heat.level(now) * L.w.climate : 0;
    lookFx.u('uShimmer').value = shimmer > 0.001 && screenRect(heater!.heat!.box, lookFx.u('uRect').value) ? shimmer : 0;
    lookFx.u('uTime').value = clock.ambient;
    lookFx.u('uDesat').value = look.offlineDesat(now);
  }
  // Parallax stays within 6 pt of every pin on screen; it rests while the diorama is up.
  rig.parallax = wantTilt && !eggs.dioramaUp;
  rig.pinPoints = views
    .filter((v) => lastAnchors[v.device.id]?.[2])
    .map((v) => {
      const p = v.root.getWorldPosition(new THREE.Vector3());
      p.y += PIN_HEIGHT;
      return p;
    });
  rig.update(now);
  if (shotCam) {
    // Look test shots: a plain portrait camera on the avatar (the rig keeps the building framing rules).
    camera.position.copy(shotCam.pos);
    camera.lookAt(shotCam.target);
    camera.fov = shotCam.fov;
    camera.near = 0.1;
    camera.far = 80;
    camera.shiftY = 0;
    camera.updateProjectionMatrix();
    camera.updateMatrix();
    camera.updateMatrixWorld(true);
  }
  const fog = scene.fog as THREE.Fog;
  fog.near = Math.max(25, rig.view.dist + 10);
  fog.far = Math.max(60, rig.view.dist + 45);
  warehouse?.updateFades(camera);
  // Ceiling high bays read as black bars from above: they fade with the roof unless selected.
  const roof = warehouse?.roofOpacity() ?? 1;
  for (const v of views) v.setFixtureOpacity?.(v.device.id === selectedId ? 1 : roof);
  renderer.dissolve.alpha = 1 - smooth((now - dissolve.t0) / dissolve.dur);
  renderer.render(dt);
  if (pendingCut) {
    // The frame just drawn is the old view: keep it and fade it out over the new one.
    renderer.dissolve.snapshot(renderer.gl);
    pendingCut.apply();
    dissolve.t0 = now;
    dissolve.dur = pendingCut.seconds;
    pendingCut = undefined;
  }
  if (!SHOTS) labels.render(scene, camera);
  sendAnchors();
  if (stillMoving(now)) clock.wake(now);
  if (!shownSent && warehouse && cars.length === layout.parking.length) {
    shownSent = true;
    // The frame is on screen once the browser presents it, at the next animation frame.
    requestAnimationFrame(() => {
      shownMs = Math.round(performance.now()); // ms since navigation start
      send({ type: 'shown', ms: shownMs });
    });
  }
}

const lastView = { world: new THREE.Matrix4(), proj: new THREE.Matrix4() };
/**
 * Render on demand: is anything still animating that no Fade or Spring covers? Signals keep the twin
 * awake (a CO alert's haze and hazards, the heat shimmer, eggs, the garage, a mood wave, a dissolve);
 * decor loops on the ambient clock don't. A camera that moved since the last frame always counts.
 */
function stillMoving(now: number): boolean {
  return busyReasons(now, true).length > 0;
}

/** What keeps the twin awake right now (debug: `__twin.debug.awakeReasons()`). */
function busyReasons(now: number, first = false): string[] {
  const out: string[] = [];
  const add = (why: string, on: unknown) => {
    if (on) out.push(why);
    return first && out.length > 0;
  };
  const camMoved = !matrixClose(lastView.world, camera.matrixWorld) || !matrixClose(lastView.proj, camera.projectionMatrix);
  if (first) {
    lastView.world.copy(camera.matrixWorld);
    lastView.proj.copy(camera.projectionMatrix);
  }
  if (add('camera moved', camMoved) || add('camera rig', rig.busy(now)) || add('eggs', eggs.busy(now))) return out;
  if (add('dissolve', pendingCut || renderer.dissolve.alpha > 0.001) || add('garage', warehouse?.garage?.busy(now))) return out;
  if (add('cars', cars.some((c) => c.busy(now)))) return out;
  if (add('people', people?.busy(now))) return out;
  for (const v of views) if (add(`device ${v.device.id}`, v.busy?.(now))) return out;
  if (add('mood wave', mood.mesh?.visible)) return out;
  if (add('CO alert haze', !reduceMotion && haze.alert.value(now) > 0.001)) return out; // the haze keeps drifting
  add('heat shimmer', (renderer.look.u('uShimmer').value as number) > 0.001);
  return out;
}

function matrixClose(a: THREE.Matrix4, b: THREE.Matrix4): boolean {
  for (let i = 0; i < 16; i++) if (Math.abs(a.elements[i] - b.elements[i]) > 1e-6) return false;
  return true;
}

/** Project a world box to a screen UV rect (0..1, y up). False when it is behind the camera. */
function screenRect(box: THREE.Box3, out: THREE.Vector4): boolean {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const x of [box.min.x, box.max.x])
    for (const y of [box.min.y, box.max.y])
      for (const z of [box.min.z, box.max.z]) {
        tmpV.set(x, y, z).applyMatrix4(camera.matrixWorldInverse);
        if (tmpV.z > -0.1) return false;
        tmpV.set(x, y, z).project(camera);
        x0 = Math.min(x0, tmpV.x);
        x1 = Math.max(x1, tmpV.x);
        y0 = Math.min(y0, tmpV.y);
        y1 = Math.max(y1, tmpV.y);
      }
  out.set((x0 + 1) / 2, (y0 + 1) / 2, (x1 + 1) / 2, (y1 + 1) / 2);
  return true;
}

/** Pin anchors in CSS points: 0.9 m above each device, hidden off screen or under the inset bands. */
function computeAnchors(): Record<string, [number, number, boolean]> {
  camera.updateMatrixWorld();
  const w = window.innerWidth;
  const h = window.innerHeight;
  const band = rig.band();
  const out: Record<string, [number, number, boolean]> = {};
  for (const view of views) {
    view.root.getWorldPosition(tmpV);
    tmpV.y += PIN_HEIGHT;
    const inFront = tmpV.clone().applyMatrix4(camera.matrixWorldInverse).z < 0;
    tmpV.project(camera);
    const x = ((tmpV.x + 1) / 2) * w;
    const y = ((1 - tmpV.y) / 2) * h;
    const visible = inFront && x >= 0 && x <= w && y >= band.top && y <= h - band.bottom;
    out[view.device.id] = [Math.round(x * 10) / 10, Math.round(y * 10) / 10, visible];
  }
  return out;
}

function sendAnchors(): void {
  if (!views.length || !initialized) return;
  const t = performance.now();
  if (!anchorsForce && t - lastAnchorsAt < ANCHOR_MS) return;
  const next = computeAnchors();
  const changed =
    anchorsForce ||
    anchorsDirty ||
    Object.entries(next).some(([id, [x, y, v]]) => {
      const p = lastAnchors[id];
      return !p || Math.abs(p[0] - x) >= 0.5 || Math.abs(p[1] - y) >= 0.5 || p[2] !== v;
    });
  if (!changed) return;
  anchorsForce = false;
  anchorsDirty = false;
  // A fixed 30 per second cadence that stays aligned with 60 and 120 Hz frames.
  lastAnchorsAt = Math.max(lastAnchorsAt + ANCHOR_MS, t - ANCHOR_MS);
  lastAnchors = next;
  send({ type: 'anchors', anchors: next });
}

let drawnWakes = -1;
let lastLoopAt = 0;
/** Thermal: at most 60 frames a second, also on 120 Hz screens (a callback this soon after the last is skipped). */
const MIN_FRAME_MS = 1000 / 60 - 4;
/**
 * One animation frame. Render on demand: nothing is drawn (and decor time stands still) while the page
 * is hidden or the app is in the background, or while nothing changes; see `clock.wake`.
 */
function loop(t: number): void {
  requestAnimationFrame(loop);
  if (t - lastLoopAt < MIN_FRAME_MS) return;
  lastLoopAt = t;
  clock.tick();
  if (document.visibilityState === 'hidden' || (!clock.awake && clock.wakes === drawnWakes)) {
    clock.sleep();
    return;
  }
  frame();
  drawnWakes = clock.wakes;
}

window.addEventListener('resize', () => {
  clock.wake();
  renderer.resize();
  labels.setSize(window.innerWidth, window.innerHeight);
  VIEWPORT.value.set(window.innerWidth, window.innerHeight);
  anchorsDirty = true;
});

// --- Debug hooks (window.__twin.debug) ------------------------------------------------
function setScenario(name: Scenario): void {
  mood.t0 = -1e9; // a scenario replaces any mood in flight
  store.setMany(scenarioStates(name, devices));
}

const ready = load().then(() => {
  if (!isNative()) {
    initialized = true;
    anchorsForce = true;
    setScenario('idle');
    if (!SHOTS) {
      startMock(store, devices, {
        scenario: setScenario,
        send: (m) => handle(m),
        select: (id) => select(id),
        egg: (name, arg) => debug.egg(name, arg),
        cars: cars.map((c) => ({ id: c.bay.id, model: c.bay.model })),
        people: peopleFile.people.map((p) => ({ id: p.id, name: p.name })),
        activities: peopleFile.activities.map((a) => ({ id: a.id, label: a.label })),
        setHour: (h) => debug.setHour(h),
      });
    }
  }
  updateBrightness(true);
  send({ type: 'ready', version: BRIDGE_VERSION });
  if (!isNative()) updateWant();
  if (params.has('perf') && params.get('perf') !== '0') {
    startPerfHud(
      {
        stats: () => renderer.stats(),
        awake: () => clock.awake,
        // Orbiting: the phase sweeps the whole building, as in earlier runs.
        touch: (phase, id, x, y) => rig.gesture.input(phase, id, x, y, { other: rig.dragMode === 'pan' }),
        viewport: (top, bottom, interactive) => handle({ type: 'viewport', insetTop: top, insetBottom: bottom, interactive }),
        shownMs: () => shownMs,
        egg: (name) => debug.egg(name),
        reset: () => {
          eggs.reset();
          rig.recenter(true);
        },
      },
      { auto: params.has('auto') },
    );
  }
});

const debug = {
  ready,
  stats: () => renderer.stats(),
  /** Every texture the scene uses, keyed by where (check:webkit reads each one back through WebGL). */
  textures: () => sceneTextures(),
  frameFit: () => rig.frameFit(),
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
    updateBrightness(true);
  },
  camera: (preset: Parameters<CameraRig['goPreset']>[0], instant = true) => {
    if (selectedId) select(null, false);
    rig.goPreset(preset, instant);
    rig.update();
    warehouse?.updateFades(camera, instant);
  },
  focus: (id: string, instant = false) => focusOn(id, instant),
  select: (id: string | null, instant = false) => {
    if (instant && id) focusOn(id, true);
    select(id, !instant);
  },
  /** Settle every fade and the camera at the current time (shots). */
  settle: () => {
    rig.setInsets(rig.insets.top, rig.insets.bottom, true);
    look.setTab(look.tab, true);
    look.setSelected(!!selectedId, true);
    look.setOnline(online, true);
    rig.update();
    warehouse?.updateFades(camera, true);
  },
  viewport: (top: number, bottom: number, instant = false) => {
    rig.setInsets(top, bottom, instant);
    anchorsDirty = true;
  },
  tab: (t: Tab, instant = false) => {
    look.setTab(t, instant);
    document.body.dataset.tab = t;
  },
  mood: (name: string, rgb: [number, number, number]) => handle({ type: 'mood', name, color: rgb }),
  send: (msg: Inbound) => handle(msg),
  receive: (msg: unknown) => (window as unknown as { homedt: { receive(m: unknown): void } }).homedt.receive(msg),
  snapGarage: () => warehouse?.garage?.snap(warehouse.garage.target),
  carLights: (head: number, tail: number) => cars.forEach((c) => c.setLights(head, tail)),
  blink: (pattern: 'welcome' | 'hazard') => cars.forEach((c) => c.blink(pattern)),
  cars: () => cars.map((c) => ({ id: c.bay.id, model: c.bay.model, placeholder: c.isPlaceholder, position: toLayout(c.root.position) })),
  anchors: () => computeAnchors(),
  /** Camera state for independent projection checks. */
  cameraState: () => ({
    position: camera.position.toArray(),
    quaternion: camera.quaternion.toArray(),
    fov: camera.fov,
    aspect: camera.aspect,
    near: camera.near,
    far: camera.far,
    shiftY: camera.shiftY,
    width: window.innerWidth,
    height: window.innerHeight,
    band: rig.band(),
    preset: rig.preset,
    flying: rig.flying,
  }),
  intent: (): Intent['kind'] => rig.currentIntent.kind,
  lookState: () => ({ tab: look.tab, reduceMotion, online, selected: selectedId, security, mode, insets: rig.insets, offlineDesat: look.offlineDesat() }),
  shownMs: () => shownMs,
  entity: (id: string) => store.get(id),
  /** Stop refitting (as after a user gesture). */
  grab: () => rig.grab(),
  view: () => ({ ...rig.view, target: rig.view.target.toArray(), equivalent: rig.equivalentDistance(), limits: rig.zoomLimits() }),
  reflections: (on: boolean) => (renderer.reflection.enabled = on),
  scenarios: SCENARIOS,
  // --- Bridge 1.3 (design 9) ---
  /** Outbound messages (not anchors), newest last. */
  sent: () => sent.slice(),
  clearSent: () => void sent.splice(0),
  /** The tab's default camera (9.4). */
  tabCamera: (t: Tab, instant = true) => {
    if (selectedId) select(null, false);
    rig.goTab(t, instant);
    rig.update();
    warehouse?.updateFades(camera, instant);
  },
  /** 9.7 login pose (as on the first init in the app). */
  login: () => {
    rig.goLogin();
    rig.update();
    warehouse?.updateFades(camera, true);
  },
  /** Scripted touches through the gesture layer: phase, pointer id, CSS point. */
  touch: (phase: 'down' | 'move' | 'up', id: number, x: number, y: number) => rig.gesture.input(phase, id, x, y),
  dragMode: () => rig.dragMode,
  moved: () => rig.isMoved,
  pull: () => rig.pullZoom(),
  tilt: (pitch: number, roll: number, instant = false) => {
    rig.setTilt(pitch, roll);
    if (instant) rig.snapTilt();
  },
  resetEggs: () => eggs.reset(),
  wantTilt: () => wantTilt,
  /** Run an egg directly (the mock panel and scripts). car_rev takes a bay id (default all four). */
  egg: (name: EggName, arg?: string) => {
    if (!EGGS.includes(name)) throw new Error(`unknown egg ${name}`);
    if (name === 'car_rev') for (const c of cars.filter((x) => !arg || x.bay.id === arg)) eggs.carRev(c);
    else if (name === 'comfy_couch') eggs.couch();
    else if (name === 'party') eggs.shake();
    else if (eggs.dioramaUp) eggs.dioramaLand();
    else eggs.dioramaLift();
  },
  eggs: () => eggs.active(),
  couchPieces: () => eggs.couchPieces,
  surroundings: () => surroundings?.stats,
  probe: (id: string) => views.find((v) => v.device.id === id)?.probe?.(clock.now),
  garage: () => ({ value: warehouse?.garage?.value() ?? 0, target: warehouse?.garage?.target ?? 0, previewing: !!warehouse?.garage?.previewing }),
  /** Screen point (CSS) of a layout point, for scripted taps. */
  screenOf: (x: number, y: number, z: number) => {
    camera.updateMatrixWorld();
    const v = P(x, y, z).project(camera);
    return [((v.x + 1) / 2) * window.innerWidth, ((1 - v.y) / 2) * window.innerHeight];
  },
  /** Rear three-quarter view of one car (clips of the car rev). */
  frameCar: (id: string, instant = true) => {
    const c = cars.find((x) => x.bay.id === id);
    if (!c) return;
    const [cx, cz] = c.bay.center;
    const [w, l] = c.bay.size;
    const box = new THREE.Box3().setFromPoints([P(cx - w / 2 - 0.6, 0, cz - l / 2 - 0.4), P(cx + w / 2 + 0.6, 1.5, cz + l / 2 + 1.6)]);
    rig.frameBoxFrom(box, (cx < layout.building.width / 2 ? 165 : 155) * (Math.PI / 180), (30 * Math.PI) / 180, instant);
    rig.update();
    warehouse?.updateFades(camera, instant);
  },
  /** Frame a layout box [x0, y0, z0, x1, y1, z1] from azimuth and elevation in degrees (shots and clips). */
  frameLayout: (b: number[], azDeg: number, elDeg: number, instant = true) => {
    if (selectedId) select(null, false);
    const box = new THREE.Box3().setFromPoints([P(b[0], b[1], b[2]), P(b[3], b[4], b[5])]);
    rig.frameBoxFrom(box, (azDeg * Math.PI) / 180, (elDeg * Math.PI) / 180, instant);
    rig.update();
    warehouse?.updateFades(camera, instant);
  },
  /** Look test turnaround: one avatar alone on open floor in its idle, the camera at `azDeg` around it
   * (0 = in front), full length or a head and shoulders close-up. */
  avatarTurn: (id: string, azDeg: number, closeup = false, at: [number, number] = [6.1, 15.2]) => {
    const [x, z] = at;
    if (people) people.manual = true;
    for (const a of avatars) a.root.visible = a.id === id || id === 'both';
    const shown = avatars.filter((a) => a.root.visible);
    if (!shown.length) return;
    shown.forEach((a, i) => {
      a.place(x + (shown.length > 1 ? (i - 0.5) * 0.62 : 0), z, 0, -1);
      a.play('idle', 0, true);
    });
    // Camera at azDeg around the avatar (0 = in front: it faces layout -z), a little above eye level.
    const az = (azDeg * Math.PI) / 180;
    const H = Math.max(...shown.map((a) => a.body.height));
    const headY = shown[0].body.headY;
    const dist = closeup ? 1.75 : id === 'both' ? 3.5 : 2.2;
    const ty = closeup ? headY : H * 0.5;
    shotCam = { pos: P(x + Math.sin(az) * dist, ty + (closeup ? 0.08 : 0.42), z - Math.cos(az) * dist), target: P(x, ty, z), fov: closeup ? 30 : 40 };
    clock.wake();
  },
  /** Back to the rig's camera after a look test shot. */
  clearShotCam: () => {
    shotCam = undefined;
    if (people) people.manual = false;
    for (const a of avatars) a.root.visible = true;
  },
  avatars: () => avatars.map((a) => ({ id: a.id, move: a.move, triangles: a.triangles, position: toLayout(a.root.position), visible: a.root.visible })),
  // --- People (bridge 1.4, design 11) ---
  /** Everyone's state: here, activity, spot, move, position, opacity. */
  people: () => people?.state() ?? [],
  /** Presence as the app sends it: [{ id, present, ghost?, override? }]. */
  presence: (list: { id: string; present: boolean; ghost?: boolean; override?: string | null }[]) =>
    handle({ type: 'people', people: list.map((p) => ({ ghost: false, override: null, since: null, ...p })) }),
  /** Time of day for the people (hours, fractional); null goes back to the local clock. */
  setHour: (h: number | null) => {
    hourOverride = h ?? undefined;
    clock.wake();
  },
  /** The brain's clock runs this many times faster (sped-up clips). */
  peopleTimeScale: (k: number) => people && (people.timeScale = k),
  /** Pin a variant for a person (shots): 'creeper' or 'wrench' for car jobs. */
  pinVariant: (id: string, v: string | null) => (v ? people?.brain.pins.set(id, v as never) : people?.brain.pins.delete(id)),
  /** Everyone away, no pins, 3 PM, real brain speed (between shots). */
  resetPeople: () => {
    if (!people) return;
    for (const id of ['aayush', 'sid']) people.brain.pins.delete(id);
    hourOverride = 15;
    moodName = '';
    people.reset(clock.now);
    people.select(null);
    debug.settlePeople();
  },
  /** Frame one person (or both, 'both') from azimuth and elevation in degrees, `size` meters around them. */
  framePerson: (id: string, azDeg: number, elDeg: number, size = 2.4) => {
    const list = avatars.filter((a) => id === 'both' || a.id === id);
    if (!list.length) return;
    const box = new THREE.Box3();
    for (const a of list) {
      const p = a.root.getWorldPosition(new THREE.Vector3());
      box.expandByPoint(p.clone().add(new THREE.Vector3(-size / 2, 0, -size / 2)));
      box.expandByPoint(p.clone().add(new THREE.Vector3(size / 2, a.body.height + 0.5, size / 2)));
    }
    rig.frameBoxFrom(box, (azDeg * Math.PI) / 180, (elDeg * Math.PI) / 180, true);
    rig.update();
    warehouse?.updateFades(camera, true);
  },
  /** Skip walks and fades: everyone at their plan (shots). */
  settlePeople: () => {
    people?.update(clock.now);
    people?.settle(clock.now);
    people?.update(clock.now);
  },
  /** Screen point (CSS) of a person's chest, for scripted taps. */
  personScreen: (id: string) => {
    const a = avatars.find((x) => x.id === id);
    if (!a) return undefined;
    camera.updateMatrixWorld();
    const v = a.root.getWorldPosition(new THREE.Vector3()).setY(a.body.height * 0.55).project(camera);
    return [((v.x + 1) / 2) * window.innerWidth, ((1 - v.y) / 2) * window.innerHeight];
  },
  /** Tap a layout point `count` times through the gesture layer (2 = a double tap). */
  tapLayout: (x: number, y: number, z: number, count = 1) => {
    camera.updateMatrixWorld();
    const v = P(x, y, z).project(camera);
    const sx = ((v.x + 1) / 2) * window.innerWidth;
    const sy = ((1 - v.y) / 2) * window.innerHeight;
    for (let i = 0; i < count; i++) {
      rig.gesture.input('down', 9, sx, sy);
      rig.gesture.input('up', 9, sx, sy);
    }
  },
  /** Where the draw calls and triangles come from: visible meshes per top-level group, lights, materials. */
  census: () => census(),
  awakeReasons: () => busyReasons(clock.now),
  /** Adaptive quality's effect steps, by hand (tests): `bloom`, then `detail`. */
  shed: (effect: Shed, on = true) => renderer.shed(effect, on),
  /** Debug: compiled shader programs by name. */
  programs: (keys = false) => (renderer.gl.info.programs ?? []).map((p) => (keys ? `${p.name} ${p.cacheKey}` : p.name)),
  carScreen: (id: string) => {
    const c = cars.find((x) => x.bay.id === id);
    if (!c) return undefined;
    camera.updateMatrixWorld();
    const v = c.root.getWorldPosition(new THREE.Vector3()).setY(0.9).project(camera);
    return [((v.x + 1) / 2) * window.innerWidth, ((1 - v.y) / 2) * window.innerHeight];
  },
};
(window as unknown as { __twin: { debug: typeof debug } }).__twin = { debug };

if (SHOTS) clock.pause();
requestAnimationFrame(loop);

// --- Helpers -----------------------------------------------------------------------
function census(): Record<string, unknown> {
  const groups: Record<string, { meshes: number; triangles: number; materials: Set<string>; casters: number }> = {};
  const lights: string[] = [];
  const groupOf = (o: THREE.Object3D): string => {
    const path: string[] = [];
    for (let p: THREE.Object3D | null = o; p && p !== scene; p = p.parent) path.unshift(p.name || p.type);
    if (path[0] === 'warehouse') return `warehouse/${path[1] ?? ''}`;
    if (path[0] === 'devices') return 'devices';
    return path[0] ?? '?';
  };
  scene.traverseVisible((o) => {
    const l = o as THREE.Light;
    if (l.isLight) lights.push(`${l.type}${l.castShadow ? ' (shadow)' : ''} ${l.intensity.toFixed(2)}`);
    const m = o as THREE.Mesh;
    if (!m.isMesh || !m.layers.test(camera.layers)) return;
    const mats = Array.isArray(m.material) ? m.material : [m.material];
    if (mats.every((x) => !x.visible)) return;
    const g = (groups[groupOf(o)] ??= { meshes: 0, triangles: 0, materials: new Set(), casters: 0 });
    g.meshes++;
    const geo = m.geometry;
    const count = geo.index ? geo.index.count : geo.attributes.position.count;
    g.triangles += (count / 3) * ((m as unknown as THREE.InstancedMesh).count ?? 1);
    for (const x of mats) g.materials.add(`${x.type}:${x.name}`);
    if (m.castShadow) g.casters++;
  });
  return {
    groups: Object.fromEntries(Object.entries(groups).map(([k, v]) => [k, { ...v, materials: v.materials.size }])),
    lights,
  };
}

function sceneTextures(): { where: string; texture: THREE.Texture }[] {
  const found = new Map<THREE.Texture, string>();
  const add = (v: unknown, where: string) => {
    if ((v as THREE.Texture | null)?.isTexture && !found.has(v as THREE.Texture)) found.set(v as THREE.Texture, where);
  };
  add(scene.background, 'scene.background');
  add(scene.environment, 'scene.environment');
  scene.traverse((o) => {
    const mats = (o as THREE.Mesh).material;
    if (!mats) return;
    for (const m of Array.isArray(mats) ? mats : [mats]) {
      for (const [k, v] of Object.entries(m)) add(v, `${o.name || o.type}.${k}`);
      for (const [k, u] of Object.entries((m as THREE.ShaderMaterial).uniforms ?? {})) add(u?.value, `${o.name || o.type}.${k}`);
    }
  });
  return [...found].map(([texture, where]) => ({ where, texture }));
}

function backgroundTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = 16;
  c.height = 512;
  const g = c.getContext('2d')!;
  const grad = g.createLinearGradient(0, 0, 0, 512);
  grad.addColorStop(0, '#111729');
  grad.addColorStop(0.55, '#0b0f1a');
  grad.addColorStop(1, '#070a12');
  g.fillStyle = grad;
  g.fillRect(0, 0, 16, 512);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
