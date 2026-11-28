import * as THREE from 'three';
import type { Layout } from '../types';
import { clock, smoother } from '../clock';
import { P } from './coords';

const FULL_TRAVEL_S = 5; // closed to open
const LAYER_GROWTH = 0.045; // coil radius growth per turn

interface Slat {
  pivot: THREE.Group;
  restY: number;
}

/**
 * Roll-up door: each slat travels up the curtain plane and then wraps onto the drum, one after
 * another. Position follows the real door position (0 closed, 1 open) at a constant speed.
 * A cool daylight wash spills in from the opening as it rises.
 */
export class GarageDoor {
  readonly center: THREE.Vector3;
  private slats: Slat[] = [];
  private drum?: THREE.Group;
  private drumCenter = new THREE.Vector3();
  private curtainZ = 0;
  private r0 = 0.3;
  private wAxis = new THREE.Vector3(0, 0, 1);
  private kAxis = new THREE.Vector3();
  private travel = 4.5;
  private from = 0;
  private to = 0;
  private t0 = -1e9;
  private dur = 0;
  private last = -1;
  private light?: THREE.RectAreaLight;
  private readonly wash: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private readonly apron: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private readonly sky: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private readonly width: number;
  private readonly height: number;
  readonly group = new THREE.Group();

  private bounds: THREE.Vector3;

  constructor(root: THREE.Object3D, opening: Layout['openings'][number], building: Layout['building']) {
    this.bounds = new THREE.Vector3(building.width, building.height, building.length);
    const up = new THREE.Vector3(0, 1, 0);
    this.width = opening.to - opening.from;
    this.height = opening.height;
    this.center = P((opening.from + opening.to) / 2, opening.height / 2, 0);
    root.updateMatrixWorld(true);

    // Re-pivot each slat and the drum on their own bounding-box centers so they can move freely.
    const box = new THREE.Box3();
    const nodes: THREE.Object3D[] = [];
    root.traverse((o) => {
      if (/^garage_slat_\d+$/.test(o.name)) nodes.push(o);
    });
    nodes.sort((a, b) => a.name.localeCompare(b.name));
    for (const n of nodes) {
      box.setFromObject(n);
      const c = box.getCenter(new THREE.Vector3());
      const pivot = new THREE.Group();
      pivot.name = `${n.name}_pivot`;
      pivot.position.copy(c);
      root.add(pivot);
      pivot.updateMatrixWorld(true);
      pivot.attach(n);
      this.slats.push({ pivot, restY: c.y });
      this.curtainZ = c.z;
    }
    this.instance(root);
    const drumNode = root.getObjectByName('garage_drum');
    if (drumNode) {
      box.setFromObject(drumNode);
      box.getCenter(this.drumCenter);
      this.drum = new THREE.Group();
      this.drum.position.copy(this.drumCenter);
      root.add(this.drum);
      this.drum.updateMatrixWorld(true);
      this.drum.attach(drumNode);
      this.r0 = Math.abs(this.curtainZ - this.drumCenter.z);
      this.wAxis.set(0, 0, Math.sign(this.curtainZ - this.drumCenter.z) || 1);
    } else {
      this.drumCenter.set(this.center.x, opening.height + 0.35, this.curtainZ - 0.3);
    }
    this.kAxis.crossVectors(this.wAxis, up).normalize();
    const lowest = this.slats.length ? this.slats[0].restY : 0.15;
    this.travel = this.drumCenter.y - lowest + 0.05;

    // Daylight: wash across the floor inside, a bright apron outside, and a sky card seen from inside.
    this.wash = flatDecal(gradientTexture('wash'), this.width + 2.4, 8);
    this.wash.position.copy(P((opening.from + opening.to) / 2, 0.014, 4));
    this.apron = flatDecal(gradientTexture('apron'), this.width + 4, 6);
    this.apron.position.copy(P((opening.from + opening.to) / 2, 0.004, -3));
    this.sky = new THREE.Mesh(
      new THREE.PlaneGeometry(this.width + 1.2, opening.height + 0.4),
      new THREE.MeshBasicMaterial({ map: gradientTexture('sky'), color: 0x000000, toneMapped: false }),
    );
    this.sky.position.copy(P((opening.from + opening.to) / 2, (opening.height + 0.4) / 2, -0.6));
    this.sky.rotation.y = Math.PI; // face into the building
    this.group.add(this.wash, this.apron, this.sky);
    this.apply(0);
  }

  /**
   * Identical slats (same geometry and material) draw as one InstancedMesh; the named nodes stay in
   * the graph (hidden) and their pivots drive the instance matrices.
   */
  private instance(root: THREE.Object3D): void {
    const groups = new Map<string, { mesh: THREE.Mesh; slat: number }[]>();
    this.slats.forEach((s, i) => {
      s.pivot.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        // Same shape: same material, vertex and index counts, and bounding box size. Quantized
        // geometry differs per slat, but identical shapes quantize identically.
        const g = m.geometry;
        g.computeBoundingBox();
        const size = g.boundingBox!.getSize(new THREE.Vector3());
        const key = [(m.material as THREE.Material).uuid, g.attributes.position.count, g.index?.count ?? 0, size.x.toFixed(4), size.y.toFixed(4), size.z.toFixed(4)].join('|');
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key)!.push({ mesh: m, slat: i });
      });
    });
    for (const members of groups.values()) {
      if (members.length < 2) continue;
      const first = members[0].mesh;
      const inst = new THREE.InstancedMesh(first.geometry, first.material, members.length);
      inst.name = 'garage_slats_instanced';
      inst.receiveShadow = true;
      inst.frustumCulled = false;
      root.add(inst);
      const offsets = members.map(({ mesh, slat }) => {
        mesh.visible = false;
        const pivot = this.slats[slat].pivot;
        pivot.updateMatrixWorld(true);
        // Mesh transform relative to its pivot.
        return { slat, local: new THREE.Matrix4().copy(pivot.matrixWorld).invert().multiply(mesh.matrixWorld) };
      });
      this.instanced.push({ inst, offsets });
    }
  }

  private instanced: { inst: THREE.InstancedMesh; offsets: { slat: number; local: THREE.Matrix4 }[] }[] = [];

  private syncInstances(): void {
    const m = new THREE.Matrix4();
    for (const { inst, offsets } of this.instanced) {
      offsets.forEach(({ slat, local }, i) => {
        const p = this.slats[slat].pivot;
        p.updateMatrix();
        inst.setMatrixAt(i, m.multiplyMatrices(p.matrix, local));
      });
      inst.instanceMatrix.needsUpdate = true;
    }
  }

  /** Real-time light for the daylight wash (optional, from the light budget). */
  setLight(light: THREE.RectAreaLight): void {
    this.light = light;
    light.width = this.width;
    light.height = 0.01;
    light.color.set(0xcfe0ff);
    light.position.copy(P(this.center.x, 0, -0.05));
    light.lookAt(this.center.x, 0, -10);
    this.group.add(light);
  }

  /** 0 closed .. 1 open. */
  value(now = clock.now): number {
    if (this.dur <= 0) return this.to;
    return this.from + (this.to - this.from) * smoother((now - this.t0) / this.dur);
  }

  get target(): number {
    return this.to;
  }

  setTarget(f: number, now = clock.now): void {
    f = THREE.MathUtils.clamp(f, 0, 1);
    if (f === this.to) return;
    this.from = this.value(now);
    this.to = f;
    this.t0 = now;
    this.dur = Math.max(0.6, Math.abs(f - this.from) * FULL_TRAVEL_S);
  }

  snap(f: number): void {
    this.from = this.to = f;
    this.dur = 0;
  }

  update(camera: THREE.Camera, now = clock.now): void {
    const f = this.value(now);
    if (f !== this.last) this.apply(f);
    this.last = f;
    // Daylight card behind the opening: only seen from inside the building.
    const c = camera.position;
    const inside = c.x > 0 && c.x < this.bounds.x && c.z < -0.3 && c.z > -this.bounds.z;
    this.sky.visible = f > 0.001 && inside;
  }

  private apply(f: number): void {
    const up = new THREE.Vector3(0, 1, 0);
    const d = f * this.travel;
    const yTop = this.drumCenter.y;
    for (const s of this.slats) {
      const y = s.restY + d;
      if (y <= yTop) {
        s.pivot.position.set(s.pivot.position.x, y, this.curtainZ);
        s.pivot.quaternion.identity();
      } else {
        const a = y - yTop;
        const theta = a / (this.r0 + LAYER_GROWTH * 0.5);
        const r = this.r0 + (LAYER_GROWTH * theta) / (2 * Math.PI);
        const p = this.drumCenter.clone().addScaledVector(up, r * Math.sin(theta)).addScaledVector(this.wAxis, r * Math.cos(theta));
        s.pivot.position.set(s.pivot.position.x, p.y, p.z);
        s.pivot.quaternion.setFromAxisAngle(this.kAxis, theta);
      }
    }
    this.drum?.quaternion.setFromAxisAngle(this.kAxis, d / this.r0);
    this.syncInstances();

    // Daylight follows the open height.
    const open = THREE.MathUtils.clamp(f * 1.15, 0, 1);
    const k = Math.pow(open, 0.8);
    this.wash.visible = this.apron.visible = k > 0.001;
    this.wash.material.color.setRGB(0.42, 0.5, 0.62).multiplyScalar(k * 0.4);
    this.wash.scale.set(1, 0.35 + 0.65 * k, 1);
    this.wash.position.z = -(0.0 + 4 * (0.35 + 0.65 * k));
    this.apron.material.color.setRGB(0.5, 0.58, 0.7).multiplyScalar(k * 0.2);
    this.sky.material.color.setRGB(1, 1, 1).multiplyScalar(0.25 + 0.75 * k);
    if (this.light) {
      const h = Math.max(0.01, open * this.height);
      this.light.height = h;
      this.light.position.y = h / 2;
      this.light.intensity = 4.5 * k;
    }
  }
}

function flatDecal(map: THREE.Texture, w: number, d: number) {
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(w, d),
    new THREE.MeshBasicMaterial({
      map,
      color: 0x000000,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    }),
  );
  m.rotation.x = -Math.PI / 2;
  m.renderOrder = 2;
  return m;
}

function gradientTexture(kind: 'wash' | 'apron' | 'sky'): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 128;
  const g = c.getContext('2d')!;
  if (kind === 'sky') {
    const grad = g.createLinearGradient(0, 0, 0, 128);
    grad.addColorStop(0, '#6f8fbf');
    grad.addColorStop(0.55, '#c9d9ee');
    grad.addColorStop(1, '#e9eef5');
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 128);
  } else {
    // Flat planes: canvas top (v = 1) points into the building, so the wash is bright at the bottom.
    const grad = g.createLinearGradient(0, kind === 'wash' ? 128 : 0, 0, kind === 'wash' ? 0 : 128);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.35, 'rgba(255,255,255,0.45)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 128);
    const side = g.createLinearGradient(0, 0, 64, 0);
    side.addColorStop(0, 'rgba(0,0,0,1)');
    side.addColorStop(0.18, 'rgba(0,0,0,0)');
    side.addColorStop(0.82, 'rgba(0,0,0,0)');
    side.addColorStop(1, 'rgba(0,0,0,1)');
    g.globalCompositeOperation = 'destination-out';
    g.fillStyle = side;
    g.fillRect(0, 0, 64, 128);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
