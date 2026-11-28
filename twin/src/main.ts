import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { CSS2DObject, CSS2DRenderer } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import bundledLayout from '../../contracts/layout.json';
import bundledDevices from '../../contracts/devices.json';
import type { Device, DeviceFile, Layout } from './types';
import { StateStore } from './state';
import { BRIDGE_VERSION, isNative, listen, send, type Inbound } from './bridge';
import { buildBuilding, type Building } from './scene/building';
import { createDeviceView, type AirLevel, type DeviceView, type Env } from './scene/devices';
import { P, toLayout } from './scene/coords';
import { startMock } from './mock';

// --- Renderer, camera, controls ---------------------------------------------
const app = document.getElementById('app')!;
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
app.appendChild(renderer.domElement);

const labels = new CSS2DRenderer();
labels.setSize(window.innerWidth, window.innerHeight);
labels.domElement.className = 'labels';
app.appendChild(labels.domElement);

const scene = new THREE.Scene();
const BG = new THREE.Color(0x0e0e12);
scene.background = BG;

const camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.1, 200);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.maxPolarAngle = Math.PI / 2.05;
controls.minDistance = 2;
controls.maxDistance = 45;

const hemi = new THREE.HemisphereLight(0xbfc7ff, 0x1a1a22, 0.35);
const sun = new THREE.DirectionalLight(0xffffff, 0.35);
sun.position.set(-8, 20, 10);
sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);
scene.add(hemi, sun);

// --- World state -------------------------------------------------------------
const store = new StateStore();
let layout = bundledLayout as unknown as Layout; // validated by npm run check:contracts
let devices = (bundledDevices as unknown as DeviceFile).devices;
let building: Building | undefined;
let views: DeviceView[] = [];
let world = new THREE.Group();
scene.add(world);

let garageTarget = 0;
let garageNow = 0;
let heatTarget = 0;
let heatNow = 0;
let mode: 'view' | 'edit' = 'view';
let placingId: string | undefined;

const airFog: Record<AirLevel, { color: number; density: number }> = {
  good: { color: 0x0e0e12, density: 0 },
  unknown: { color: 0x0e0e12, density: 0 },
  moderate: { color: 0x3a2a08, density: 0.02 },
  poor: { color: 0x3a0a0a, density: 0.035 },
};

const env: Env = {
  setGarageTarget: (f) => (garageTarget = f),
  setHeating: (on) => (heatTarget = on ? 1 : 0),
  setAirQuality: (level) => {
    const f = airFog[level];
    scene.fog = f.density > 0 ? new THREE.FogExp2(f.color, f.density) : null;
  },
};

function build(nextLayout: Layout, nextDevices: Device[]) {
  // Label DOM nodes outlive their objects unless removed explicitly.
  world.traverse((o) => {
    if (o instanceof CSS2DObject) o.element.remove();
  });
  scene.remove(world);
  world = new THREE.Group();
  layout = nextLayout;
  devices = nextDevices;
  building = buildBuilding(layout);
  world.add(building.group);
  views = devices.map((d) => createDeviceView(d, env));
  for (const v of views) {
    world.add(v.root);
    v.update(store);
  }
  scene.add(world);
  building.setGarageOpen(garageNow);
}

function frameAll() {
  const { width: W, length: L, height: H } = layout.building;
  controls.target.copy(P(W / 2, 0.5, L / 2));
  camera.position.copy(P(W / 2 + W * 0.15, H * 3.2, -L * 0.55));
  controls.update();
}

store.onChange((entityId) => {
  for (const v of views) if (v.entities.includes(entityId)) v.update(store);
});

// --- Picking -----------------------------------------------------------------
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
let downAt: { x: number; y: number } | undefined;

renderer.domElement.addEventListener('pointerdown', (e) => (downAt = { x: e.clientX, y: e.clientY }));
renderer.domElement.addEventListener('pointerup', (e) => {
  if (!downAt || Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 6) return;
  pointer.set((e.clientX / window.innerWidth) * 2 - 1, -(e.clientY / window.innerHeight) * 2 + 1);
  raycaster.setFromCamera(pointer, camera);

  if (mode === 'edit' && placingId && building) {
    const hit = raycaster.intersectObject(building.floor)[0];
    const view = views.find((v) => v.device.id === placingId);
    if (hit && view) {
      view.root.position.set(hit.point.x, view.root.position.y, hit.point.z);
      const position = toLayout(view.root.position);
      view.device.position = position;
      send({ type: 'placed', deviceId: placingId, position });
      placingId = undefined;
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

// --- Focus animation -----------------------------------------------------------
let focus: { from: THREE.Vector3; to: THREE.Vector3; camFrom: THREE.Vector3; camTo: THREE.Vector3; t: number } | undefined;
function focusOn(deviceId: string) {
  const v = views.find((x) => x.device.id === deviceId);
  if (!v) return;
  const to = v.root.getWorldPosition(new THREE.Vector3());
  const offset = camera.position.clone().sub(controls.target).setLength(6);
  focus = { from: controls.target.clone(), to, camFrom: camera.position.clone(), camTo: to.clone().add(offset), t: 0 };
}

// --- Bridge ------------------------------------------------------------------
function applyOverrides(list: Device[], overrides?: Record<string, string>): Device[] {
  if (!overrides) return list;
  return list.map((d) => (overrides[d.id] ? { ...d, entity_id: overrides[d.id] } : d));
}

listen((msg: Inbound) => {
  switch (msg.type) {
    case 'init': {
      const nextDevices = applyOverrides(msg.devices?.devices ?? devices, msg.entityOverrides);
      if (msg.states) store.setMany(msg.states);
      build(msg.layout ?? layout, nextDevices);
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
  }
});

// --- Loop --------------------------------------------------------------------
const timer = new THREE.Timer();
function loop(timestamp?: number) {
  timer.update(timestamp);
  const dt = Math.min(timer.getDelta(), 0.1);
  const time = timer.getElapsed();

  // Roll-up door moves at roughly 0.25 of its travel per second.
  if (garageNow !== garageTarget) {
    const step = dt * 0.25;
    garageNow = Math.abs(garageTarget - garageNow) <= step ? garageTarget : garageNow + Math.sign(garageTarget - garageNow) * step;
    building?.setGarageOpen(garageNow);
  }
  heatNow += (heatTarget - heatNow) * Math.min(1, dt * 2);
  building?.setHeatGlow(heatNow * (0.75 + 0.25 * Math.sin(time * 1.5)));

  for (const v of views) v.tick?.(dt, time);

  if (focus) {
    focus.t = Math.min(1, focus.t + dt * 1.5);
    const k = 1 - Math.pow(1 - focus.t, 3);
    controls.target.lerpVectors(focus.from, focus.to, k);
    camera.position.lerpVectors(focus.camFrom, focus.camTo, k);
    if (focus.t >= 1) focus = undefined;
  }

  controls.update();
  renderer.render(scene, camera);
  labels.render(scene, camera);
  requestAnimationFrame(loop);
}

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  labels.setSize(window.innerWidth, window.innerHeight);
});

// --- Start -------------------------------------------------------------------
build(layout, devices);
frameAll();
if (!isNative()) startMock(store, devices);
send({ type: 'ready', version: BRIDGE_VERSION });
loop();
