import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Layout } from '../types';
import { clock, smooth } from '../clock';
import { P } from './coords';
import { blobShadow, lightPool, radialTexture } from './fx';
import { loadGLTF } from './assets';
import { PROXY_REFLECT_LAYER, SHADOW_LAYER } from './reflection';

type Bay = Layout['parking'][number];
export type BlinkPattern = 'welcome' | 'hazard';

// Real car models from the twin-cars session: twin/cars/<model>.glb, bundled at build time.
// Convention (twin/cars/README.md): meters, Y up, nose toward +Z, footprint centered, tires on y = 0.
const CAR_URLS = import.meta.glob('../../cars/*.glb', { query: '?url', import: 'default', eager: true }) as Record<string, string>;

export function carModelUrl(model: string | undefined): string | undefined {
  if (!model) return undefined;
  return Object.entries(CAR_URLS).find(([k]) => k.endsWith(`/${model}.glb`))?.[1];
}

const VARIANT: Record<string, string> = { bmw_x5: 'suv', lamborghini_revuelto: 'coupe', bmw_m5: 'sedan', porsche_taycan: 'sedan' };

// Placeholder and proxy paint per layout color name. Real cars keep the paint from their file.
const PAINT: Record<string, number> = {
  white: 0xe9e9e6,
  black: 0x0d0e10,
  silver: 0xaab0b8,
  grey: 0x5d6168,
  gray: 0x5d6168,
  'pastel blue': 0x9cc0e0,
  red: 0x9e1b1b,
  blue: 0x1d3f8a,
  green: 0x1f4a35,
  yellow: 0xe0b020,
  orange: 0xd8641e,
};
const DEFAULT_PAINT = 0x4b4f57;

// Lit colors when a file has no userData (placeholders). Real files carry userData.emissive and
// userData.emissiveIntensity (tuned for ACES); GAIN adapts them to the twin's AgX and exposure.
const HEAD_FALLBACK = { color: new THREE.Color(0.9, 0.95, 1), intensity: 5 };
const TAIL_FALLBACK = { color: new THREE.Color(1, 0.02, 0.01), intensity: 1 };
const HEAD_GAIN = 1.3;
const TAIL_GAIN = 5;
const AMBER = new THREE.Color(1, 0.42, 0.04);
const TAIL_POOL = new THREE.Color(1, 0.06, 0.04);
const HEAD_POOL = new THREE.Color(1, 0.97, 0.92);

interface Lamp {
  mat: THREE.MeshStandardMaterial;
  color: THREE.Color;
  intensity: number;
}

/** One parked car: model, head and tail lamps, floor glow, shadow and reflection proxy. */
export class CarRig {
  readonly root = new THREE.Group();
  readonly lightMeshes: THREE.Mesh[] = [];
  /** Lamp positions (car root space) with their kind, for the shared halo sprites. */
  readonly lampPoints: { pos: THREE.Vector3; kind: 'head' | 'tail' }[] = [];
  private heads: Lamp[] = [];
  private tails: Lamp[] = [];
  private base = { head: 0, tail: 0 };
  private blinkPattern?: BlinkPattern;
  private blinkStart = 0;
  private blinkDur = 0;
  private hazard = false;
  private hazardStart = 0;
  private headPool = lightPool(2.6, 4.2);
  private tailPool = lightPool(2.4, 1.6);
  private length = 4.9;
  private tmp = new THREE.Color();
  isPlaceholder = true;
  /** Reduce Motion: hazards hold steady instead of pulsing; the welcome blink becomes one soft glow. */
  reduceMotion = false;
  /** Current lamp output (0..1) and whether it is amber, read by the halos. */
  readonly out = { head: 0, tail: 0, amber: 0 };

  constructor(readonly bay: Bay) {
    this.root.name = bay.id;
    const [cx, cz] = bay.center;
    this.root.position.copy(P(cx, 0, cz));
    this.length = bay.size[1];
    // Nose toward the back wall: layout +z, which is three -z.
    this.headPool.position.set(0, 0.012, -(this.length / 2 + 1.9));
    this.tailPool.position.set(0, 0.012, this.length / 2 + 0.6);
    this.root.add(blobShadow(bay.size[0], bay.size[1]), this.headPool, this.tailPool);
  }

  /**
   * Install a model (glTF convention, nose +Z) turned to face the back wall. Real cars are flattened to
   * one mesh per material (parked cars never move their wheels), which keeps draw calls low. `proxy` is
   * a low-poly stand-in drawn only into shadow maps and the floor reflection.
   */
  setModel(model: THREE.Object3D, placeholder: boolean, proxy?: THREE.Object3D): void {
    this.isPlaceholder = placeholder;
    const holder = new THREE.Group();
    holder.rotation.y = Math.PI;
    const body = placeholder ? model : flatten(model);
    holder.add(body);
    body.position.set(0, 0, 0);
    holder.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(body);
    const size = box.getSize(new THREE.Vector3());
    if (placeholder) {
      body.scale.set(this.bay.size[0] / size.x, 1, this.bay.size[1] / size.z);
      holder.updateMatrixWorld(true);
      box.setFromObject(body);
    }
    const c = box.getCenter(new THREE.Vector3());
    body.position.x += c.x; // holder is turned 180 degrees, so local x and z flip
    body.position.z += c.z;
    body.position.y -= box.min.y;

    const paintHex = PAINT[(this.bay.color ?? '').toLowerCase()] ?? DEFAULT_PAINT;
    const meshes: THREE.Mesh[] = [];
    body.traverse((o) => (o as THREE.Mesh).isMesh && meshes.push(o as THREE.Mesh));
    for (const m of meshes) {
      const mat = m.material as THREE.MeshStandardMaterial;
      m.castShadow = false;
      m.receiveShadow = true;
      if (!/^(headlight|taillight|paint)/.test(mat.name)) continue;
      const own = mat.clone();
      m.material = own;
      if (mat.name.startsWith('paint')) {
        if (placeholder) own.color.setHex(paintHex);
        continue;
      }
      const head = mat.name.startsWith('headlight');
      const fb = head ? HEAD_FALLBACK : TAIL_FALLBACK;
      const ud = mat.userData as { emissive?: number[]; emissiveIntensity?: number };
      const lamp: Lamp = {
        mat: own,
        color: Array.isArray(ud.emissive) ? new THREE.Color().fromArray(ud.emissive) : fb.color.clone(),
        intensity: (ud.emissiveIntensity ?? fb.intensity) * (head ? HEAD_GAIN : TAIL_GAIN),
      };
      own.emissive.set(0x000000);
      own.emissiveIntensity = 1;
      (head ? this.heads : this.tails).push(lamp);
      this.lightMeshes.push(m);
    }
    this.root.add(holder);

    // Lamp anchors from the file (placeholders: estimated from the box).
    this.root.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(this.root.matrixWorld).invert();
    body.traverse((o) => {
      const m = /^lamp_(head|tail)_[lr]$/.exec(o.name);
      if (m) this.lampPoints.push({ pos: o.getWorldPosition(new THREE.Vector3()).applyMatrix4(inv), kind: m[1] as 'head' | 'tail' });
    });
    if (!this.lampPoints.length) {
      const b = new THREE.Box3().setFromObject(body).applyMatrix4(inv);
      for (const sx of [-0.33, 0.33]) {
        this.lampPoints.push({ pos: new THREE.Vector3(sx * size.x, 0.7, b.min.z), kind: 'head' });
        this.lampPoints.push({ pos: new THREE.Vector3(sx * size.x, 0.85, b.max.z), kind: 'tail' });
      }
    }

    // Shadow and reflection proxy, sized to the real body and painted its average color.
    const stand = proxy ?? (placeholder ? body : undefined);
    if (stand) {
      const p = stand === body ? body.clone(true) : stand;
      const realBox = new THREE.Box3().setFromObject(body).applyMatrix4(inv);
      const rs = realBox.getSize(new THREE.Vector3());
      const pHolder = new THREE.Group();
      pHolder.add(p);
      p.position.set(0, 0, 0);
      p.rotation.set(0, Math.PI, 0);
      p.scale.set(1, 1, 1);
      pHolder.updateMatrixWorld(true);
      const pb = new THREE.Box3().setFromObject(p);
      const ps = pb.getSize(new THREE.Vector3());
      p.scale.set(rs.x / ps.x, rs.y / ps.y, rs.z / ps.z);
      pHolder.updateMatrixWorld(true);
      pb.setFromObject(p);
      p.position.sub(pb.getCenter(new THREE.Vector3())).add(realBox.getCenter(new THREE.Vector3()));
      const paint = meshes.map((m) => m.material as THREE.MeshStandardMaterial).find((mm) => mm.name.startsWith('paint'));
      // One merged mesh per car (vertex colors: body paint, dark glass), so the reflection pass and each
      // shadow map draw it once.
      const bodyColor = paint?.color ?? new THREE.Color(paintHex);
      const dark = new THREE.Color(0x0a0c10);
      const parts: THREE.BufferGeometry[] = [];
      pHolder.updateMatrixWorld(true);
      p.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        const name = (m.material as THREE.Material).name;
        if (/^(headlight|taillight)/.test(name)) return;
        const g = new THREE.BufferGeometry();
        const src = m.geometry;
        g.setAttribute('position', src.attributes.position.clone());
        g.setAttribute('normal', src.attributes.normal.clone());
        if (src.index) g.setIndex(src.index.clone());
        const geo = dequantize(g);
        geo.applyMatrix4(m.matrixWorld);
        const c = name.startsWith('glass') || name.startsWith('trim') ? dark : bodyColor;
        const cols = new Float32Array(geo.attributes.position.count * 3);
        for (let i = 0; i < cols.length; i += 3) c.toArray(cols, i);
        geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
        parts.push(geo);
      });
      pHolder.clear();
      const merged = mergeGeometries(parts, false);
      if (merged) {
        const mesh = new THREE.Mesh(merged, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.35, metalness: 0.2 }));
        mesh.name = `${this.bay.id}_proxy`;
        mesh.castShadow = true;
        mesh.layers.set(PROXY_REFLECT_LAYER);
        mesh.layers.enable(SHADOW_LAYER);
        pHolder.add(mesh);
      }
      this.root.add(pHolder);
    }
    this.update(clock.now);
  }

  setLights(head: number, tail: number): void {
    this.base.head = THREE.MathUtils.clamp(head, 0, 1);
    this.base.tail = THREE.MathUtils.clamp(tail, 0, 1);
  }

  blink(pattern: BlinkPattern, durationMs = pattern === 'welcome' ? 1200 : 4800, now = clock.now): void {
    this.blinkPattern = pattern;
    this.blinkStart = now;
    this.blinkDur = durationMs / 1000;
  }

  setHazard(on: boolean, now = clock.now): void {
    if (on && !this.hazard) this.hazardStart = now;
    this.hazard = on;
  }

  update(now = clock.now): void {
    let head = this.base.head;
    let tail = this.base.tail;
    let amber = 0;
    const hazard = (t: number) => (this.reduceMotion ? 0.8 : hazardPulse(t));
    if (this.blinkPattern) {
      const t = (now - this.blinkStart) / Math.max(0.01, this.blinkDur);
      if (t >= 1 || t < 0) this.blinkPattern = undefined;
      else if (this.blinkPattern === 'welcome') {
        // Two quick blinks; with Reduce Motion one soft glow.
        const b = this.reduceMotion ? smooth(t / 0.15) * (1 - smooth((t - 0.75) / 0.25)) : pulse(t, 0, 0.25) + pulse(t, 0.42, 0.67);
        head = Math.max(head, b);
        tail = Math.max(tail, b);
      } else {
        const p = hazard(now - this.blinkStart);
        head = Math.max(head, p);
        tail = Math.max(tail, p);
        amber = 1;
      }
    }
    if (this.hazard) {
      const p = hazard(now - this.hazardStart);
      head = Math.max(head, p);
      tail = Math.max(tail, p);
      amber = 1;
    }
    for (const l of this.heads) l.mat.emissive.copy(amber ? AMBER : l.color).multiplyScalar(head * l.intensity * (amber ? 0.9 : 1));
    for (const l of this.tails) l.mat.emissive.copy(l.color).multiplyScalar(tail * l.intensity);
    this.out.head = head;
    this.out.tail = tail;
    this.out.amber = amber;
    const headColor = this.tmp.copy(amber ? AMBER : HEAD_POOL);
    this.headPool.visible = head > 0.001;
    this.headPool.material.color.copy(headColor).multiplyScalar(head * (amber ? 0.4 : 0.6));
    this.tailPool.visible = tail > 0.001;
    this.tailPool.material.color.copy(TAIL_POOL).multiplyScalar(tail * 0.5);
  }
}

const pulse = (t: number, a: number, b: number): number => {
  const e = 0.05;
  return smooth((t - a) / e) * (1 - smooth((t - (b - e)) / e));
};

/** Slow hazard pulse: 1.6 s period, soft on and off. */
const hazardPulse = (t: number): number => {
  const ph = ((t % 1.6) + 1.6) % 1.6;
  return Math.pow(Math.sin((Math.min(ph, 0.9) / 0.9) * Math.PI), 1.5);
};

/** Bake every mesh into model space and merge per material: one draw call per material per car. */
function flatten(model: THREE.Object3D): THREE.Object3D {
  model.updateMatrixWorld(true);
  const rootInv = new THREE.Matrix4().copy(model.matrixWorld).invert();
  const groups = new Map<THREE.Material, THREE.BufferGeometry[]>();
  model.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || Array.isArray(m.material)) return;
    const g = dequantize(m.geometry);
    g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(rootInv, m.matrixWorld));
    if (!groups.has(m.material)) groups.set(m.material, []);
    groups.get(m.material)!.push(g);
  });
  const out = new THREE.Group();
  out.name = model.name || 'car';
  for (const [mat, geos] of groups) {
    const names = new Set(geos.flatMap((g) => Object.keys(g.attributes)));
    for (const g of geos) fillMissing(g, names);
    const merged = geos.length > 1 ? mergeGeometries(geos, false) : geos[0];
    if (!merged) {
      for (const g of geos) out.add(new THREE.Mesh(g, mat));
      continue;
    }
    merged.computeBoundingBox();
    merged.computeBoundingSphere();
    const mesh = new THREE.Mesh(merged, mat);
    mesh.name = mat.name;
    out.add(mesh);
  }
  // Keep the lamp anchors (empties) for the halos.
  model.traverse((o) => {
    if (/^lamp_/.test(o.name)) {
      const e = new THREE.Object3D();
      e.name = o.name;
      e.applyMatrix4(new THREE.Matrix4().multiplyMatrices(rootInv, o.matrixWorld));
      out.add(e);
    }
  });
  return out;
}

/** Float32 copy of every attribute (meshopt files use quantized ints with node scales). */
function dequantize(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const out = new THREE.BufferGeometry();
  for (const [name, a] of Object.entries(g.attributes)) {
    const attr = a as THREE.BufferAttribute;
    const arr = new Float32Array(attr.count * attr.itemSize);
    for (let i = 0; i < attr.count; i++) for (let k = 0; k < attr.itemSize; k++) arr[i * attr.itemSize + k] = attr.getComponent(i, k);
    out.setAttribute(name, new THREE.BufferAttribute(arr, attr.itemSize));
  }
  if (g.index) out.setIndex(Array.from(g.index.array as ArrayLike<number>));
  else out.setIndex([...Array(g.attributes.position.count).keys()]);
  return out;
}

function fillMissing(g: THREE.BufferGeometry, names: Set<string>): void {
  const n = g.attributes.position.count;
  const size: Record<string, number> = { normal: 3, uv: 2, uv1: 2, uv2: 2, color: 3, tangent: 4 };
  for (const name of names) {
    if (g.attributes[name]) continue;
    const item = size[name] ?? 3;
    const arr = new Float32Array(n * item);
    if (name === 'color' || name === 'tangent') arr.fill(1);
    g.setAttribute(name, new THREE.BufferAttribute(arr, item));
  }
  for (const name of Object.keys(g.attributes)) if (!names.has(name)) g.deleteAttribute(name);
}

/**
 * Soft halo sprites at every lamp of every car in one instanced draw call. Each halo faces the camera
 * and fades as its lamp turns away.
 */
export class LampHalos {
  readonly mesh: THREE.InstancedMesh;
  private lamps: { rig: CarRig; pos: THREE.Vector3; dir: THREE.Vector3; kind: 'head' | 'tail' }[] = [];
  private color = new THREE.Color();

  constructor(rigs: CarRig[]) {
    for (const rig of rigs) {
      rig.root.updateMatrixWorld(true);
      for (const l of rig.lampPoints) {
        const pos = l.pos.clone().applyMatrix4(rig.root.matrixWorld);
        // Heads point toward the back wall (three -z), tails toward the front.
        const dir = new THREE.Vector3(0, 0, l.kind === 'head' ? -1 : 1).applyQuaternion(rig.root.quaternion);
        this.lamps.push({ rig, pos, dir, kind: l.kind });
      }
    }
    const geo = new THREE.PlaneGeometry(1, 1);
    const dirs = new Float32Array(this.lamps.length * 3);
    this.lamps.forEach((l, i) => l.dir.toArray(dirs, i * 3));
    geo.setAttribute('aDir', new THREE.InstancedBufferAttribute(dirs, 3));
    const mat = new THREE.ShaderMaterial({
      uniforms: { uMap: { value: radialTexture() } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        attribute vec3 aDir;
        varying vec2 vUv;
        varying vec3 vColor;
        void main() {
          vUv = uv;
          vec4 center = modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          float scale = length(instanceMatrix[0].xyz);
          vec3 toCam = normalize(cameraPosition - center.xyz);
          float facing = smoothstep(-0.1, 0.6, dot(toCam, aDir));
          vColor = instanceColor * facing;
          vec4 mv = viewMatrix * center;
          mv.xy += position.xy * scale;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap;
        varying vec2 vUv;
        varying vec3 vColor;
        void main() { gl_FragColor = vec4(vColor * texture2D(uMap, vUv).a, 1.0); }`,
    });
    this.mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, this.lamps.length));
    this.mesh.name = 'lamp_halos';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 8;
    const m = new THREE.Matrix4();
    this.lamps.forEach((l, i) => {
      m.makeScale(l.kind === 'head' ? 0.7 : 0.55, 1, 1).setPosition(l.pos);
      this.mesh.setMatrixAt(i, m);
      this.mesh.setColorAt(i, new THREE.Color(0, 0, 0));
    });
  }

  update(): void {
    this.lamps.forEach((l, i) => {
      const o = l.rig.out;
      if (l.kind === 'head') this.color.copy(o.amber ? AMBER : HEAD_POOL).multiplyScalar(o.head * 0.55);
      else this.color.copy(TAIL_POOL).multiplyScalar(o.tail * 0.5);
      this.mesh.setColorAt(i, this.color);
    });
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }
}

/** Loads every bay's car: the real model from twin/cars when present, a placeholder otherwise. */
export async function buildCars(
  renderer: THREE.WebGLRenderer,
  layout: Layout,
  placeholders: Promise<Map<string, THREE.Object3D>>,
  log: (msg: string) => void,
): Promise<CarRig[]> {
  const rigs = await Promise.all(
    layout.parking.map(async (bay) => {
      const rig = new CarRig(bay);
      const url = carModelUrl(bay.model);
      const [gltf, ph] = await Promise.all([url ? loadGLTF(renderer, url).catch((err) => (log(`car ${bay.model}: ${String(err)}, using placeholder`), undefined)) : undefined, placeholders]);
      const tpl = ph.get(VARIANT[bay.model ?? ''] ?? 'sedan') ?? ph.values().next().value;
      if (gltf) rig.setModel(gltf.scene, false, tpl?.clone(true));
      else if (tpl) rig.setModel(tpl.clone(true), true);
      return rig;
    }),
  );
  return rigs.sort((a, b) => a.bay.id.localeCompare(b.bay.id));
}
