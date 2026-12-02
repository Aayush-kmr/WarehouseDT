import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Layout } from '../types';
import { clock, easeOut, smooth } from '../clock';
import { P } from './coords';
import { blobShadow, lightPool, radialTexture } from './fx';
import { loadGLTF } from './assets';
import { PROXY_REFLECT_LAYER, SHADOW_LAYER } from './reflection';

type Bay = Layout['parking'][number];
export type BlinkPattern = 'welcome' | 'hazard';
/** Car rev flavors (design 9.6): BMWs double flash, the Revuelto spits a flame, the Taycan is silent
 * with a blue sweep along its light bar. */
export type CarFlavor = 'bmw' | 'revuelto' | 'taycan' | 'other';
export const REV_S = 1.8; // one rev, start to end (the egg's active span)
export const REV_COOLDOWN_S = 3;
const SQUAT = (2 * Math.PI) / 180; // 2 degrees
const SQUAT_SPRING = { response: 0.42, damping: 0.42 };

// Real car models from the twin-cars session: twin/cars/<model>.glb, bundled at build time.
// Convention (twin/cars/README.md): meters, Y up, nose toward +Z, footprint centered, tires on y = 0.
const CAR_URLS = import.meta.glob('../../cars/*.glb', { query: '?url', import: 'default', eager: true }) as Record<string, string>;
/** Phone tier: about 60k triangles per car (npm run car-lods), same nodes and materials. */
const LOD_URLS = import.meta.glob('../../cars/lod/*.glb', { query: '?url', import: 'default', eager: true }) as Record<string, string>;

export function carModelUrl(model: string | undefined, lod = false): string | undefined {
  if (!model) return undefined;
  const find = (urls: Record<string, string>) => Object.entries(urls).find(([k]) => k.endsWith(`/${model}.glb`))?.[1];
  return (lod ? find(LOD_URLS) : undefined) ?? find(CAR_URLS);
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
  private length = 4.9;
  isPlaceholder = true;
  /** Reduce Motion: hazards hold steady instead of pulsing; the welcome blink becomes one soft glow. */
  reduceMotion = false;
  /** Current lamp output (0..1) and whether it is amber, read by the halos. */
  readonly out = { head: 0, tail: 0, amber: 0 };
  readonly flavor: CarFlavor;
  /** Squat pivot at the rear axle; `pose` holds the body and its proxy. */
  private pivot = new THREE.Group();
  private pose = new THREE.Group();
  /** Exhaust tips (root space); none for the Taycan. */
  readonly exhausts: THREE.Vector3[] = [];
  private revT0 = -1e9;
  private sweep = { uRevSweep: { value: -3 }, uRevAmt: { value: 0 }, uRevHalf: { value: 0.9 } };

  /** Start a rev (car_rev egg) unless this car is in its 3 s cooldown. True if it started. */
  rev(now = clock.now): boolean {
    if (now - this.revT0 < REV_COOLDOWN_S) return false;
    this.revT0 = now;
    clock.wake(now + REV_S);
    return true;
  }

  resetRev(): void {
    this.revT0 = -1e9;
  }

  /** Seconds into the current rev, or -1 when not revving. */
  revTime(now = clock.now): number {
    const t = now - this.revT0;
    return t >= 0 && t < REV_S ? t : -1;
  }

  constructor(
    readonly bay: Bay,
    private roomAhead = Infinity, // meters from the nose to the front wall
  ) {
    this.root.name = bay.id;
    const [cx, cz] = bay.center;
    this.root.position.copy(P(cx, 0, cz));
    this.length = bay.size[1];
    this.root.add(blobShadow(bay.size[0], bay.size[1]));
    const m = bay.model ?? '';
    this.flavor = m.startsWith('bmw') ? 'bmw' : m === 'lamborghini_revuelto' ? 'revuelto' : m === 'porsche_taycan' ? 'taycan' : 'other';
    // Rear axle, nose toward +z: a rev squats the rear and lifts the nose about this point.
    this.pivot.position.set(0, 0.32, -this.length * 0.31);
    this.pose.position.copy(this.pivot.position).negate();
    this.pivot.add(this.pose);
    this.root.add(this.pivot);
  }

  /**
   * Install a model (glTF convention, nose +Z), parked nose out: facing the garage door on the front
   * wall. Real cars are flattened to
   * one mesh per material (parked cars never move their wheels), which keeps draw calls low. `proxy` is
   * a low-poly stand-in drawn only into shadow maps and the floor reflection.
   */
  setModel(model: THREE.Object3D, placeholder: boolean, proxy?: THREE.Object3D, withProxy = true): void {
    this.isPlaceholder = placeholder;
    const holder = new THREE.Group();
    // glTF +Z is three +z, which is layout -z: toward the front wall and the garage door.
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
    body.position.x -= c.x;
    body.position.z -= c.z;
    body.position.y -= box.min.y;

    const paintHex = PAINT[(this.bay.color ?? '').toLowerCase()] ?? DEFAULT_PAINT;
    const meshes: THREE.Mesh[] = [];
    body.traverse((o) => (o as THREE.Mesh).isMesh && meshes.push(o as THREE.Mesh));
    for (const m of meshes) {
      const mat = m.material as THREE.MeshStandardMaterial;
      m.castShadow = false;
      m.receiveShadow = true;
      // Glass: one draw, not three's back then front pass for double-sided transparent meshes.
      if (mat.transparent) mat.forceSinglePass = true;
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
      if (!head && this.flavor === 'taycan') patchLightBar(own, this.sweep);
    }
    this.pose.add(holder);
    this.sweep.uRevHalf.value = Math.max(0.3, size.x * 0.42);
    {
      // Exhaust tips at the rear: twin pipes low on the BMWs, one high center outlet on the Revuelto.
      const zr = -size.z / 2 + 0.05; // the body is centered on z, nose toward +z
      if (this.flavor === 'revuelto') this.exhausts.push(new THREE.Vector3(0, 0.74, zr + 0.08));
      else if (this.flavor !== 'taycan') for (const sx of [-0.42, 0.42]) this.exhausts.push(new THREE.Vector3(sx * Math.min(1, size.x / 1.9), 0.3, zr));
    }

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
        this.lampPoints.push({ pos: new THREE.Vector3(sx * size.x, 0.7, b.max.z), kind: 'head' });
        this.lampPoints.push({ pos: new THREE.Vector3(sx * size.x, 0.85, b.min.z), kind: 'tail' });
      }
    }

    // Shadow and reflection proxy, sized to the real body and painted its average color.
    const stand = withProxy ? (proxy ?? (placeholder ? body : undefined)) : undefined;
    if (stand) {
      const p = stand === body ? body.clone(true) : stand;
      const realBox = new THREE.Box3().setFromObject(body).applyMatrix4(inv);
      const rs = realBox.getSize(new THREE.Vector3());
      const pHolder = new THREE.Group();
      pHolder.add(p);
      p.position.set(0, 0, 0);
      p.rotation.set(0, 0, 0);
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
      this.pose.add(pHolder);
    }
    this.update(clock.now);
  }

  setLights(head: number, tail: number): void {
    this.base.head = THREE.MathUtils.clamp(head, 0, 1);
    this.base.tail = THREE.MathUtils.clamp(tail, 0, 1);
    clock.wake();
  }

  blink(pattern: BlinkPattern, durationMs = pattern === 'welcome' ? 1200 : 4800, now = clock.now): void {
    this.blinkPattern = pattern;
    this.blinkStart = now;
    this.blinkDur = durationMs / 1000;
    clock.wake(now + this.blinkDur);
  }

  setHazard(on: boolean, now = clock.now): void {
    if (on && !this.hazard) this.hazardStart = now;
    if (on !== this.hazard) clock.wake();
    this.hazard = on;
  }

  /** Lamps or body animating: a blink, hazards (a CO alert keeps them pulsing) or a rev. */
  busy(now = clock.now): boolean {
    return !!this.blinkPattern || (this.hazard && !this.reduceMotion) || this.revTime(now) >= 0;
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
    // Car rev (9.6): headlights flash twice (BMWs double flash twice), taillights glow, the body squats
    // 2 degrees and rebounds on a spring, the Taycan sweeps blue along its light bar. Reduce Motion: the
    // lights flash only.
    const rt = this.revTime(now);
    let squat = 0;
    this.sweep.uRevAmt.value = 0;
    if (rt >= 0) {
      const flash = this.flavor === 'bmw' ? pulse(rt, 0, 0.12) + pulse(rt, 0.2, 0.32) + pulse(rt, 0.56, 0.68) + pulse(rt, 0.76, 0.88) : pulse(rt, 0, 0.2) + pulse(rt, 0.34, 0.54);
      head = Math.max(head, flash);
      if (this.reduceMotion) tail = Math.max(tail, flash);
      else {
        // The Taycan keeps its red low so the blue sweep reads.
        tail = Math.max(tail, smooth(rt / 0.08) * (1 - smooth((rt - 1.0) / 0.7)) * (this.flavor === 'taycan' ? 0.3 : 1));
        squat = SQUAT * springImpulse(rt - 0.04, SQUAT_SPRING.response, SQUAT_SPRING.damping);
        if (this.flavor === 'taycan') {
          this.sweep.uRevSweep.value = -1.25 + 2.5 * smooth((rt - 0.1) / 0.75);
          this.sweep.uRevAmt.value = Math.sin(Math.PI * THREE.MathUtils.clamp((rt - 0.05) / 0.95, 0, 1));
        }
      }
    }
    this.pivot.rotation.x = -squat;
    for (const l of this.heads) l.mat.emissive.copy(amber ? AMBER : l.color).multiplyScalar(head * l.intensity * (amber ? 0.9 : 1));
    for (const l of this.tails) l.mat.emissive.copy(l.color).multiplyScalar(tail * l.intensity);
    this.out.head = head;
    this.out.tail = tail;
    this.out.amber = amber;
  }

  /** Floor light pools in front of and behind the car (root space): [center z, width, depth]. Nose
   * toward the front wall (layout -z, three +z). */
  get pools(): { head: [number, number, number]; tail: [number, number, number] } {
    const depth = Math.max(0.8, Math.min(4.2, this.roomAhead - 0.1));
    return { head: [this.length / 2 + depth / 2, 2.6, depth], tail: [-(this.length / 2 + 0.6), 2.4, 1.6] };
  }
}

/**
 * Impulse response of a SwiftUI spring(response, damping), scaled so its first peak is 1: a quick squat
 * that rebounds past zero and settles.
 */
export function springImpulse(t: number, response: number, damping: number): number {
  if (t <= 0) return 0;
  const w = (2 * Math.PI) / response;
  const wd = w * Math.sqrt(1 - damping * damping);
  const x = (tt: number) => Math.exp(-damping * w * tt) * Math.sin(wd * tt);
  const peak = x(Math.atan(wd / (damping * w)) / wd);
  return x(t) / peak;
}

/** Taycan light bar: a blue band runs across it (local x) during a rev. */
function patchLightBar(mat: THREE.MeshStandardMaterial, u: Record<string, { value: number }>): void {
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (shader, r) => {
    prev.call(mat, shader, r);
    Object.assign(shader.uniforms, u);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vRevX;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRevX = position.x;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vRevX;\nuniform float uRevSweep;\nuniform float uRevAmt;\nuniform float uRevHalf;')
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        if (uRevAmt > 0.001) {
          float rx = (vRevX / uRevHalf - uRevSweep) / 0.3;
          float band = exp(-rx * rx) * uRevAmt;
          // The band replaces the red under it, so it reads blue, with a faint blue wash across the bar.
          totalEmissiveRadiance = totalEmissiveRadiance * (1.0 - 0.92 * band) + vec3(0.05, 0.3, 1.0) * (6.5 * band + 0.6 * uRevAmt);
        }`,
      );
  };
  const key = mat.customProgramCacheKey();
  mat.customProgramCacheKey = () => `${key}|lightbar`;
  mat.needsUpdate = true;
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

/** The cars' contact shadows (one texture, never overlapping, never moving) as one draw. */
export function mergeContactShadows(rigs: CarRig[]): THREE.Mesh | undefined {
  const parts = rigs.map((r) => r.root.getObjectByName('contact_shadow')).filter((o): o is THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> => !!o);
  if (parts.length < 2) return undefined;
  const geos = parts.map((m) => {
    m.updateWorldMatrix(true, false);
    return m.geometry.clone().applyMatrix4(m.matrixWorld);
  });
  const merged = new THREE.Mesh(mergeGeometries(geos)!, parts[0].material);
  merged.name = 'contact_shadow';
  merged.renderOrder = parts[0].renderOrder;
  for (const p of parts) p.removeFromParent();
  return merged;
}

/**
 * Car light glow for every car in two instanced draw calls: soft halo sprites at the lamps (each faces
 * the camera and fades as its lamp turns away) and the light pools they throw on the floor.
 */
export class LampHalos {
  readonly mesh: THREE.InstancedMesh;
  readonly floor: THREE.InstancedMesh;
  private rigs: CarRig[];
  private lamps: { rig: CarRig; pos: THREE.Vector3; dir: THREE.Vector3; kind: 'head' | 'tail' }[] = [];
  private color = new THREE.Color();

  constructor(rigs: CarRig[]) {
    this.rigs = rigs;
    for (const rig of rigs) {
      rig.root.updateMatrixWorld(true);
      for (const l of rig.lampPoints) {
        const pos = l.pos.clone().applyMatrix4(rig.root.matrixWorld);
        // Heads point toward the garage door (three +z), tails toward the back wall.
        const dir = new THREE.Vector3(0, 0, l.kind === 'head' ? 1 : -1).applyQuaternion(rig.root.quaternion);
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

    // Floor pools: head and tail per car.
    const pool = lightPool(1, 1);
    pool.geometry.rotateX(-Math.PI / 2);
    pool.material.color.set(0xffffff); // per-instance colors carry the strength
    this.floor = new THREE.InstancedMesh(pool.geometry, pool.material, Math.max(1, rigs.length * 2));
    this.floor.name = 'car_light_pools';
    this.floor.frustumCulled = false;
    this.floor.renderOrder = 2;
    rigs.forEach((rig, i) => {
      const { head, tail } = rig.pools;
      for (const [k, [z, w, d]] of [head, tail].entries()) {
        const local = new THREE.Matrix4().makeScale(w, 1, d).setPosition(0, 0.012, z);
        this.floor.setMatrixAt(i * 2 + k, new THREE.Matrix4().multiplyMatrices(rig.root.matrixWorld, local));
        this.floor.setColorAt(i * 2 + k, new THREE.Color(0, 0, 0));
      }
    });
  }

  update(): void {
    let any = false;
    this.rigs.forEach((rig, i) => {
      const o = rig.out;
      this.color.copy(o.amber ? AMBER : HEAD_POOL).multiplyScalar(o.head * (o.amber ? 0.4 : 0.6));
      this.floor.setColorAt(i * 2, this.color);
      this.color.copy(TAIL_POOL).multiplyScalar(o.tail * 0.5);
      this.floor.setColorAt(i * 2 + 1, this.color);
      any ||= o.head > 0.001 || o.tail > 0.001;
    });
    this.floor.visible = any;
    this.mesh.visible = any;
    if (this.floor.instanceColor) this.floor.instanceColor.needsUpdate = true;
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
  opts: { lod: boolean; proxies: boolean } = { lod: false, proxies: true },
): Promise<CarRig[]> {
  const rigs = await Promise.all(
    layout.parking.map(async (bay) => {
      const rig = new CarRig(bay, bay.center[1] - bay.size[1] / 2);
      const url = carModelUrl(bay.model, opts.lod);
      const [gltf, ph] = await Promise.all([url ? loadGLTF(renderer, url).catch((err) => (log(`car ${bay.model}: ${String(err)}, using placeholder`), undefined)) : undefined, placeholders]);
      const tpl = ph.get(VARIANT[bay.model ?? ''] ?? 'sedan') ?? ph.values().next().value;
      if (gltf) rig.setModel(gltf.scene, false, opts.proxies ? tpl?.clone(true) : undefined, opts.proxies);
      else if (tpl) rig.setModel(tpl.clone(true), true, undefined, opts.proxies);
      return rig;
    }),
  );
  shareMaterials(rigs);
  return rigs.sort((a, b) => a.bay.id.localeCompare(b.bay.id));
}

/** Roles every car animates on its own (paint per car, lamps per car) keep their own materials. */
const OWN_ROLES = /^(paint|headlight|taillight)/;

/**
 * Cars share identical materials (same type, values and textures; glass is rebuilt from the same values for
 * every car): fewer materials to upload and fewer program switches between draws.
 */
function shareMaterials(rigs: CarRig[]): number {
  const seen = new Map<string, THREE.Material>();
  let shared = 0;
  const key = (m: THREE.MeshStandardMaterial) => {
    const p = m as THREE.MeshPhysicalMaterial;
    const values = [m.type, m.name.split(/[^a-z]/)[0], m.color.getHex(), m.roughness, m.metalness, m.opacity, m.transparent, m.side, m.vertexColors, m.alphaTest];
    values.push(m.emissive.getHex(), m.emissiveIntensity, m.envMapIntensity, m.depthWrite, m.flatShading, p.clearcoat, p.clearcoatRoughness, p.ior, p.transmission, p.sheen);
    for (const t of [m.map, m.normalMap, m.roughnessMap, m.metalnessMap, m.aoMap, m.emissiveMap, m.alphaMap]) values.push(t?.uuid ?? '-');
    values.push(m.normalScale.x, m.normalScale.y, m.onBeforeCompile.toString().length);
    return values.join('|');
  };
  for (const rig of rigs) {
    rig.root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || Array.isArray(mesh.material)) return;
      const mat = mesh.material as THREE.MeshStandardMaterial;
      if (!mat.isMeshStandardMaterial || OWN_ROLES.test(mat.name) || mesh.name.endsWith('_proxy')) return;
      const k = key(mat);
      const prev = seen.get(k);
      if (!prev) seen.set(k, mat);
      else if (prev !== mat) {
        mesh.material = prev;
        shared++;
      }
    });
  }
  return shared;
}

/**
 * Car rev particles for every car in two instanced draws (only while a rev runs): grey exhaust puffs
 * drifting back and up, and the Revuelto's flickering orange flame. Camera-facing sprites.
 */
export class RevFx {
  readonly smoke: THREE.InstancedMesh;
  readonly flame: THREE.InstancedMesh;
  private alpha: THREE.InstancedBufferAttribute;
  private m = new THREE.Matrix4();
  private c = new THREE.Color();
  private p = new THREE.Vector3();
  static readonly MAX = 48;

  constructor(private rigs: CarRig[]) {
    const make = (additive: boolean) => {
      const geo = new THREE.PlaneGeometry(1, 1);
      const alpha = new THREE.InstancedBufferAttribute(new Float32Array(RevFx.MAX).fill(0), 1);
      geo.setAttribute('aAlpha', alpha);
      const mat = new THREE.ShaderMaterial({
        uniforms: { uMap: { value: radialTexture() } },
        transparent: true,
        depthWrite: false,
        blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
        vertexShader: /* glsl */ `
          attribute float aAlpha;
          varying vec2 vUv;
          varying vec3 vColor;
          varying float vAlpha;
          void main() {
            vUv = uv;
            vColor = instanceColor;
            vAlpha = aAlpha;
            vec4 center = modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
            float scale = length(instanceMatrix[0].xyz);
            vec4 mv = viewMatrix * center;
            mv.xy += position.xy * scale;
            gl_Position = projectionMatrix * mv;
          }`,
        fragmentShader: additive
          ? /* glsl */ `
          uniform sampler2D uMap;
          varying vec2 vUv;
          varying vec3 vColor;
          varying float vAlpha;
          void main() { gl_FragColor = vec4(vColor * texture2D(uMap, vUv).a * vAlpha, 1.0); }`
          : /* glsl */ `
          uniform sampler2D uMap;
          varying vec2 vUv;
          varying vec3 vColor;
          varying float vAlpha;
          void main() { gl_FragColor = vec4(vColor, texture2D(uMap, vUv).a * vAlpha); }`,
      });
      const mesh = new THREE.InstancedMesh(geo, mat, RevFx.MAX);
      mesh.frustumCulled = false;
      mesh.renderOrder = 9;
      mesh.visible = false;
      mesh.count = 0;
      for (let i = 0; i < RevFx.MAX; i++) mesh.setColorAt(i, new THREE.Color(0, 0, 0));
      return { mesh, alpha };
    };
    const smoke = make(false);
    const flame = make(true);
    this.smoke = smoke.mesh;
    this.smoke.name = 'rev_smoke';
    this.alpha = smoke.alpha;
    this.flame = flame.mesh;
    this.flame.name = 'rev_flame';
    this.flameAlpha = flame.alpha;
  }

  private flameAlpha: THREE.InstancedBufferAttribute;

  update(now: number, reduceMotion: boolean): void {
    let ns = 0;
    let nf = 0;
    for (const rig of this.rigs) {
      const t = rig.revTime(now);
      if (t < 0 || reduceMotion) continue;
      rig.root.updateMatrixWorld();
      const back = new THREE.Vector3(0, 0, -1).transformDirection(rig.root.matrixWorld);
      rig.exhausts.forEach((ex, e) => {
        const base = ex.clone().applyMatrix4(rig.root.matrixWorld);
        // Exhaust puff: six soft grey blobs, staggered, growing as they drift back and up.
        for (let i = 0; i < 6 && ns < RevFx.MAX; i++) {
          const age = t - (0.08 + i * 0.05);
          const life = 1.3;
          if (age < 0 || age >= life) continue;
          const k = age / life;
          const side = Math.sin(i * 2.3 + e * 1.7) * 0.25 * easeOut(k);
          this.p.copy(base).addScaledVector(back, 0.25 + 1.3 * easeOut(k)).add(new THREE.Vector3(side, 0.1 + 0.45 * easeOut(k), 0));
          this.m.makeScale(0.3 + 1.1 * easeOut(k), 1, 1).setPosition(this.p);
          this.smoke.setMatrixAt(ns, this.m);
          this.smoke.setColorAt(ns, this.c.setRGB(0.5, 0.53, 0.58));
          this.alpha.setX(ns, 0.34 * Math.pow(1 - k, 1.6) * smooth(age / 0.08));
          ns++;
        }
        // Revuelto: an orange flame flickers at the outlet in two bursts.
        if (rig.flavor === 'revuelto') {
          const burst = pulseSoft(t, 0.06, 0.3) + pulseSoft(t, 0.38, 0.62);
          for (let i = 0; i < 3 && burst > 0.01 && nf < RevFx.MAX; i++) {
            const flick = 0.6 + 0.4 * Math.abs(Math.sin(now * 53 + i * 2.1));
            this.p.copy(base).addScaledVector(back, 0.08 + 0.13 * i);
            this.m.makeScale((0.42 - 0.09 * i) * flick, 1, 1).setPosition(this.p);
            this.flame.setMatrixAt(nf, this.m);
            this.flame.setColorAt(nf, this.c.setRGB(1, 0.42 + 0.2 * i, 0.08 + 0.1 * i).multiplyScalar(2.6));
            this.flameAlpha.setX(nf, burst * flick);
            nf++;
          }
        }
      });
    }
    for (const [mesh, n, a] of [
      [this.smoke, ns, this.alpha],
      [this.flame, nf, this.flameAlpha],
    ] as const) {
      mesh.count = n;
      mesh.visible = n > 0;
      if (n > 0) {
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
        a.needsUpdate = true;
      }
    }
  }
}

const pulseSoft = (t: number, a: number, b: number): number => smooth((t - a) / 0.04) * (1 - smooth((t - (b - 0.06)) / 0.06));
