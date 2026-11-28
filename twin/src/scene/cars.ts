import * as THREE from 'three';
import type { Layout } from '../types';
import { clock, smooth } from '../clock';
import { P } from './coords';
import { blobShadow, lightPool } from './fx';
import { loadGLTF } from './assets';

type Bay = Layout['parking'][number];
export type BlinkPattern = 'welcome' | 'hazard';

// Real car models from the twin-cars session: twin/cars/<model>.glb, picked up at build time.
// Convention (same as any glTF asset): meters, Y up, nose toward +Z, origin anywhere (we re-center).
const CAR_URLS = import.meta.glob('../../cars/*.glb', { query: '?url', import: 'default', eager: true }) as Record<
  string,
  string
>;

export function carModelUrl(model: string | undefined): string | undefined {
  if (!model) return undefined;
  const hit = Object.entries(CAR_URLS).find(([k]) => k.endsWith(`/${model}.glb`));
  return hit?.[1];
}

const VARIANT: Record<string, string> = {
  bmw_x5: 'suv',
  lamborghini_revuelto: 'coupe',
  bmw_m5: 'sedan',
  porsche_taycan: 'sedan',
};

const PAINT: Record<string, number> = {
  white: 0xe9e9e6,
  black: 0x0d0e10,
  silver: 0xaab0b8,
  grey: 0x5d6168,
  gray: 0x5d6168,
  red: 0x9e1b1b,
  blue: 0x1d3f8a,
  green: 0x1f4a35,
  yellow: 0xe0b020,
  orange: 0xd8641e,
};
const DEFAULT_PAINT = 0x4b4f57;

const HEAD_ON = new THREE.Color(1, 0.97, 0.92);
const HAZARD = new THREE.Color(1, 0.55, 0.08);
const TAIL_ON = new THREE.Color(1, 0.06, 0.04);

/** One parked car: model, head and tail light materials, floor glow. */
export class CarRig {
  readonly root = new THREE.Group();
  readonly lightMeshes: THREE.Mesh[] = [];
  private heads: THREE.MeshStandardMaterial[] = [];
  private tails: THREE.MeshStandardMaterial[] = [];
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

  /** Install a model. `model` is in glTF convention (nose +Z); we turn it to face the back wall. */
  setModel(model: THREE.Object3D, placeholder: boolean): void {
    this.isPlaceholder = placeholder;
    const holder = new THREE.Group();
    holder.add(model);
    model.rotation.y = Math.PI;
    model.position.set(0, 0, 0);
    holder.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(model);
    const size = box.getSize(new THREE.Vector3());
    if (placeholder) {
      model.scale.set(this.bay.size[0] / size.x, 1, this.bay.size[1] / size.z);
      holder.updateMatrixWorld(true);
      box.setFromObject(model);
    }
    const c = box.getCenter(new THREE.Vector3());
    model.position.x -= c.x;
    model.position.z -= c.z;
    model.position.y -= box.min.y;

    const paint = this.bay.color ? (PAINT[this.bay.color.toLowerCase()] ?? new THREE.Color(this.bay.color).getHex()) : undefined;
    const meshes: THREE.Mesh[] = [];
    model.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) meshes.push(m);
    });
    for (const m of meshes) {
      const mats = Array.isArray(m.material) ? m.material : [m.material];
      const cloned = mats.map((mat) => {
        const name = mat.name;
        if (!/^(headlight|taillight|paint)/.test(name)) return mat;
        const c = (mat as THREE.MeshStandardMaterial).clone();
        if (name.startsWith('headlight')) this.heads.push(c);
        else if (name.startsWith('taillight')) this.tails.push(c);
        else if (paint !== undefined) c.color.setHex(paint);
        else if (placeholder) c.color.setHex(DEFAULT_PAINT);
        return c;
      });
      m.material = Array.isArray(m.material) ? cloned : cloned[0];
      if (cloned.some((c) => /^(headlight|taillight)/.test(c.name))) this.lightMeshes.push(m);
    }
    // Shadows: only the big pieces, so shadow passes stay cheap.
    const ranked = meshes
      .map((m) => ({ m, v: new THREE.Box3().setFromObject(m).getSize(new THREE.Vector3()).length() }))
      .sort((a, b) => b.v - a.v);
    ranked.forEach(({ m }, i) => (m.castShadow = i < 3));
    for (const h of [...this.heads, ...this.tails]) {
      h.emissive.set(0x000000);
      h.emissiveIntensity = 1;
    }
    this.root.add(holder);
    this.update(clock.now);
  }

  setLights(levels: { head?: number; tail?: number }): void {
    if (levels.head !== undefined) this.base.head = THREE.MathUtils.clamp(levels.head, 0, 1);
    if (levels.tail !== undefined) this.base.tail = THREE.MathUtils.clamp(levels.tail, 0, 1);
  }

  blink(pattern: BlinkPattern, durationMs: number, now = clock.now): void {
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
    if (this.blinkPattern) {
      const t = (now - this.blinkStart) / Math.max(0.01, this.blinkDur);
      if (t >= 1 || t < 0) this.blinkPattern = undefined;
      else if (this.blinkPattern === 'welcome') {
        // Two blinks: on 0..0.25, off, on 0.42..0.67, off.
        const b = pulse(t, 0, 0.25) + pulse(t, 0.42, 0.67);
        head = Math.max(head, b);
        tail = Math.max(tail, b);
      } else {
        const p = hazardPulse(now - this.blinkStart);
        head = Math.max(head, p);
        tail = Math.max(tail, p);
        amber = Math.max(amber, p);
      }
    }
    if (this.hazard) {
      const p = hazardPulse(now - this.hazardStart);
      head = Math.max(head, p);
      tail = Math.max(tail, p);
      amber = Math.max(amber, p);
    }
    const headColor = this.tmp.copy(HEAD_ON).lerp(HAZARD, amber > 0 ? 1 : 0);
    for (const h of this.heads) h.emissive.copy(headColor).multiplyScalar(head * 7);
    for (const t of this.tails) t.emissive.copy(TAIL_ON).multiplyScalar(tail * 6);
    this.headPool.visible = head > 0.001;
    this.headPool.material.color.copy(headColor).multiplyScalar(head * (amber > 0 ? 0.45 : 0.6));
    this.tailPool.visible = tail > 0.001;
    this.tailPool.material.color.copy(TAIL_ON).multiplyScalar(tail * 0.5);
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

/** Builds one rig per bay: real model from twin/cars when present, placeholder otherwise. */
export async function buildCars(
  renderer: THREE.WebGLRenderer,
  layout: Layout,
  placeholders: Map<string, THREE.Object3D>,
  log: (msg: string) => void,
): Promise<CarRig[]> {
  const rigs: CarRig[] = [];
  await Promise.all(
    layout.parking.map(async (bay) => {
      const rig = new CarRig(bay);
      rigs.push(rig);
      const url = carModelUrl(bay.model);
      if (url) {
        try {
          const gltf = await loadGLTF(renderer, url);
          rig.setModel(gltf.scene, false);
          return;
        } catch (err) {
          log(`car ${bay.model}: ${String(err)}, using placeholder`);
        }
      }
      const tpl = placeholders.get(VARIANT[bay.model ?? ''] ?? 'sedan') ?? placeholders.values().next().value;
      if (tpl) rig.setModel(tpl.clone(true), true);
    }),
  );
  rigs.sort((a, b) => a.bay.id.localeCompare(b.bay.id));
  return rigs;
}
