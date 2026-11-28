// Minimal studio viewer for twin/cars/<model>.glb. Used by scripts/shots.mjs and by hand
// (npm run viewer, then http://localhost:5180/viewer/?model=bmw_m5&orbit=1).
// Render settings follow the twin (ACES, dark #0e0e12 background, room-style environment).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const q = new URLSearchParams(location.search);
const model = q.get('model') ?? 'test_carconcept';
const angle = q.get('angle') ?? 'front34';
const lightsOn = q.get('lights') === 'on';
const W = Number(q.get('w') ?? innerWidth);
const H = Number(q.get('h') ?? innerHeight);

const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(q.has('w') ? 1 : Math.min(devicePixelRatio, 2));
renderer.setSize(W, H);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
// Exposure leaves headroom above lit paint, so lit lamps (emissive x5) read brighter than white paint.
renderer.toneMappingExposure = 0.8;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0e0e12);
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.55;

// Dark studio floor with a soft key light for a contact shadow.
const floor = new THREE.Mesh(
  new THREE.CircleGeometry(14, 96).rotateX(-Math.PI / 2),
  new THREE.MeshStandardMaterial({ color: 0x121216, roughness: 0.85, metalness: 0, envMapIntensity: 0.25 }),
);
floor.receiveShadow = true;
scene.add(floor);
const key = new THREE.DirectionalLight(0xffffff, 1.2);
key.position.set(3, 8, 4);
key.castShadow = true;
key.shadow.mapSize.set(2048, 2048);
Object.assign(key.shadow.camera, { left: -4, right: 4, top: 4, bottom: -4, near: 0.5, far: 20 });
key.shadow.radius = 6;
key.shadow.bias = -0.0005;
scene.add(key, new THREE.HemisphereLight(0xbfc7ff, 0x1a1a22, 0.25));

const camera = new THREE.PerspectiveCamera(32, W / H, 0.05, 100);
const loader = new GLTFLoader()
  .setKTX2Loader(new KTX2Loader().setTranscoderPath('/node_modules/three/examples/jsm/libs/basis/').detectSupport(renderer))
  .setMeshoptDecoder(MeshoptDecoder);

const gltf = await loader.loadAsync(`/${model}.glb`);
const car = gltf.scene;
scene.add(car);

const materials = new Map();
let triangles = 0;
car.traverse((o) => {
  if (!o.isMesh) return;
  o.castShadow = true;
  o.receiveShadow = true;
  triangles += (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3;
  for (const m of [o.material].flat()) materials.set(m.name, m);
});
// Lights: the scene drives emissive from material.userData.emissive.
for (const m of materials.values()) {
  if (m.userData.emissive) {
    m.emissive.fromArray(m.userData.emissive);
    m.emissiveIntensity = lightsOn ? (m.userData.emissiveIntensity ?? 4) : 0;
  }
}

// Soft additive glow sprite at a lamp face. Like a real lamp it shows only while it faces the camera:
// opacity follows how directly the lamp (pointing +Z or -Z) faces the camera, so a headlight glows
// from the front and fades from the side, and is gone from behind. Not depth-tested, so the
// fender doesn't clip it at 3/4 angles.
let haloTex;
const halos = [];
function updateHalos() {
  for (const h of halos) {
    const toCam = camera.position.clone().sub(h.sprite.position).normalize();
    const facing = Math.max(0, toCam.z * h.dir);
    h.sprite.material.opacity = h.opacity * Math.sqrt(facing);
    h.sprite.visible = facing > 0.05;
  }
}
function halo(pos, dz, color, size, opacity) {
  if (!haloTex) {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d');
    const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.2, 'rgba(255,255,255,0.55)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 128, 128);
    haloTex = new THREE.CanvasTexture(c);
    haloTex.colorSpace = THREE.SRGBColorSpace;
  }
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: haloTex, color, opacity, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, toneMapped: false }));
  s.position.copy(pos).add(new THREE.Vector3(0, 0, dz));
  s.scale.setScalar(size);
  s.renderOrder = 10;
  halos.push({ sprite: s, dir: Math.sign(dz), opacity });
  return s;
}

// Lit lamps throw light: a spot per headlight onto the floor ahead, a red point light per taillight.
// The twin scene can do the same with the lamp_* anchor nodes in each .glb.
const lamps = {};
car.traverse((o) => { if (o.userData.lamp) lamps[o.name] = o.position.toArray().map((v) => +v.toFixed(3)); });
if (lightsOn) {
  car.updateMatrixWorld(true);
  const nose = new THREE.Box3().setFromObject(car).max.z;
  car.traverse((o) => {
    if (o.userData.lamp === 'head') {
      // Beam onto the floor about 1.6 m ahead (never onto the car: washing the area around the lamp
      // to white hides the lamp, especially on light paint) and a cool LED halo at the lamp.
      const p = o.getWorldPosition(new THREE.Vector3());
      const spot = new THREE.SpotLight(0xeef3ff, 90, 10, 0.62, 0.5, 2);
      // The beam starts just past the nose: bumpers often stick out ahead of the lamps and would
      // sit inside the cone at point-blank range.
      spot.position.set(p.x, p.y, nose + 0.2);
      spot.target.position.set(p.x * 1.2, 0, p.z + 1.6);
      scene.add(spot, spot.target, halo(p, 0.08, 0xcfdfff, 0.75, 1.0));
    } else if (o.userData.lamp === 'tail') {
      const p = o.getWorldPosition(new THREE.Vector3());
      const glow = new THREE.PointLight(0xff1a0a, 2.5, 3, 2);
      glow.position.copy(p).add(new THREE.Vector3(0, 0, -0.12));
      scene.add(glow, halo(p, -0.08, 0xff2010, 0.6, 0.8));
    }
  });
}

const box = new THREE.Box3();
car.traverse((o) => { if (o.isMesh) box.expandByObject(o); });
const size = box.getSize(new THREE.Vector3());
const wheels = {};
for (const w of ['wheel_fl', 'wheel_fr', 'wheel_rl', 'wheel_rr']) {
  const n = car.getObjectByName(w);
  if (!n) continue;
  const pivot = n.getWorldPosition(new THREE.Vector3());
  const c = new THREE.Box3().setFromObject(n).getCenter(new THREE.Vector3());
  const wb = new THREE.Box3().setFromObject(n);
  wheels[w] = { pivot: pivot.toArray().map((v) => +v.toFixed(3)), pivotOffset: +pivot.distanceTo(c).toFixed(4), bottom: +wb.min.y.toFixed(4) };
}

// Camera framing: the car is centered on x = z = 0, nose +Z, left side +X.
const L = size.z, Hh = size.y;
const target = new THREE.Vector3(0, Hh * 0.42, 0);
const views = {
  front34: [L * 0.78, Hh * 1.25, L * 0.98],
  rear34: [-L * 0.78, Hh * 1.25, -L * 0.98],
  side: [L * 1.55, Hh * 0.62, 0],
  top: [0, L * 1.95, 0.0001],
  // Not part of the shot set: a close look at the front lamps for checking lights.
  frontclose: [L * 0.32, Hh * 0.75, L * 0.62],
};
camera.position.fromArray(views[angle] ?? views.front34);
if (angle === 'top') { camera.up.set(0, 0, 1); target.set(0, 0, 0); }
if (angle === 'frontclose') target.set(size.x * 0.25, Hh * 0.45, L * 0.45);
camera.lookAt(target);

const draw = () => { updateHalos(); renderer.render(scene, camera); };

if (q.get('orbit')) {
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.copy(target);
  controls.update();
  renderer.setAnimationLoop(() => { controls.update(); draw(); });
  addEventListener('resize', () => { renderer.setSize(innerWidth, innerHeight); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); });
}
draw();

window.__stats = {
  triangles,
  materials: [...materials.keys()].sort(),
  length: +size.z.toFixed(3),
  width: +size.x.toFixed(3),
  height: +size.y.toFixed(3),
  minY: +box.min.y.toFixed(4),
  center: box.getCenter(new THREE.Vector3()).toArray().map((v) => +v.toFixed(3)),
  wheels,
  lamps,
  gl: renderer.getContext().getParameter(renderer.getContext().VERSION),
};
document.getElementById('info').textContent = q.get('orbit') ? `${model}  ${JSON.stringify(window.__stats.materials)}` : '';
// Two frames so shadow maps and PMREM settle before the screenshot.
requestAnimationFrame(() => requestAnimationFrame(() => { draw(); window.__ready = true; }));
