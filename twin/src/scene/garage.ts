import * as THREE from 'three';
import type { Layout } from '../types';
import { clock, linear, smooth, smoother, Spring } from '../clock';
import { P } from './coords';
import { computedTexture } from './fx';

const FULL_TRAVEL_S = 5; // closed to open, when the door reports no position
const UPDATE_S = 1.0; // motion 31: each reported position is reached over 1 s, linear
const LAYER_GROWTH = 0.045; // coil radius growth per turn
const PREVIEW_MAX = 0.15; // design 9.5: the garage slide lifts the door up to 15% before Face ID
const PREVIEW_FOLLOW = { response: 0.15, damping: 1 }; // follows the knob (interactive spring)
const PREVIEW_DROP = { response: 0.32, damping: 0.55 }; // release short: drops back with a small bounce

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
  private ease: (t: number) => number = smoother;
  private light?: THREE.RectAreaLight;
  private readonly amber: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private readonly wedge: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly x0: number;
  private readonly x1: number;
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
    // Amber wash on the floor inside the door while it moves (motion 31).
    this.amber = flatDecal(gradientTexture('wash'), this.width + 1.5, 3.2);
    this.amber.position.copy(P((opening.from + opening.to) / 2, 0.016, 1.6));
    this.amber.visible = false;
    // Daylight wedge: a soft volume from the opening onto the floor (design 5.3).
    this.x0 = opening.from;
    this.x1 = opening.to;
    // Fixed buffers, rewritten in place while the door moves (and compiled at load with a position attribute).
    const wedgeGeo = new THREE.BufferGeometry();
    wedgeGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(WEDGE_VERTS * 3), 3));
    wedgeGeo.setAttribute('aDepth', new THREE.BufferAttribute(new Float32Array(WEDGE_VERTS), 1));
    this.wedge = new THREE.Mesh(wedgeGeo, wedgeMaterial());
    this.wedge.renderOrder = 7;
    this.wedge.frustumCulled = false;
    this.wedge.visible = false;
    this.group.add(this.wash, this.apron, this.sky, this.amber, this.wedge);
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
      for (const m of Array.isArray(inst.material) ? inst.material : [inst.material]) {
        m.userData.fades = true; // see Renderer.compile and setupWarehouse
        m.forceSinglePass = true;
      }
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

  /** See-through door while the front wall is faded (camera outside in front): 1 solid, lower = fainter. */
  setOpacity(o: number): void {
    for (const { inst } of this.instanced) {
      const mats = Array.isArray(inst.material) ? inst.material : [inst.material];
      for (const m of mats) {
        const transparent = o < 0.999;
        if (m.transparent !== transparent) {
          m.transparent = transparent;
          m.depthWrite = !transparent;
          m.needsUpdate = true;
        }
        m.opacity = o;
      }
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

  /** Live preview (garage slide): a spring toward the knob's lift; `drop` once released short. */
  private pv?: { spring: Spring; drop: boolean; t0: number };

  /** 0 closed .. 1 open, as shown (the preview wins while it lasts). */
  value(now = clock.now): number {
    const real = this.realValue(now);
    const pv = this.pv;
    if (!pv) return real;
    let x = pv.spring.value(now);
    if (pv.drop) {
      // The door lands on its real position and bounces off it, never through it.
      if (x < real) x = real + (real - x);
      if (Math.abs(x - real) < 1e-3 && now - pv.t0 > 0.25) {
        this.pv = undefined;
        return real;
      }
    }
    return x;
  }

  private realValue(now: number): number {
    if (this.dur <= 0) return this.to;
    return this.from + (this.to - this.from) * this.ease((now - this.t0) / this.dur);
  }

  get previewing(): boolean {
    return !!this.pv && !this.pv.drop;
  }

  /** Design 9.5: lift to `f` (clamped to 15%) while the slide is dragged; null drops it back. */
  preview(f: number | null, now = clock.now): void {
    if (f === null) {
      if (!this.pv || this.pv.drop) return;
      const shown = this.value(now);
      this.pv.spring = new Spring(shown);
      this.pv.spring.set(this.to, PREVIEW_DROP.response, PREVIEW_DROP.damping, now);
      this.pv.drop = true;
      this.pv.t0 = now;
      return;
    }
    const target = Math.max(this.to, THREE.MathUtils.clamp(f, 0, PREVIEW_MAX));
    if (!this.pv || this.pv.drop) this.pv = { spring: new Spring(this.value(now)), drop: false, t0: now };
    this.pv.spring.set(target, PREVIEW_FOLLOW.response, PREVIEW_FOLLOW.damping, now);
  }

  get target(): number {
    return this.to;
  }

  /** Move to `f` (0 closed, 1 open). A reported position is reached in 1 s, linear (motion 31); a bare
   * open or close runs at the door's full-travel speed. */
  setTarget(f: number, reported = false, now = clock.now): void {
    f = THREE.MathUtils.clamp(f, 0, 1);
    if (f === this.to) {
      // A real state replaces the preview: unchanged position means the door drops back.
      if (this.pv && !this.pv.drop) this.preview(null, now);
      return;
    }
    // The real position takes over from wherever the preview left the door.
    this.from = this.value(now);
    this.pv = undefined;
    this.to = f;
    this.t0 = now;
    this.dur = reported ? UPDATE_S : Math.max(0.6, Math.abs(f - this.from) * FULL_TRAVEL_S);
    this.ease = reported ? linear : smoother;
    clock.wake(now + this.dur);
  }

  /** True while the door travels or a preview is up or settling (render on demand). */
  busy(now = clock.now): boolean {
    return !!this.pv || (this.dur > 0 && now - this.t0 < this.dur);
  }

  /** Door state from Home Assistant: amber wash while opening or closing. */
  moving = new Fade01();

  snap(f: number): void {
    this.from = this.to = f;
    this.dur = 0;
    this.pv = undefined;
    clock.wake();
  }

  update(camera: THREE.Camera, now = clock.now): void {
    const f = this.value(now);
    if (f !== this.last) this.apply(f);
    this.last = f;
    // Daylight card behind the opening: only seen from inside the building.
    const c = camera.position;
    const inside = c.x > 0 && c.x < this.bounds.x && c.z < -0.3 && c.z > -this.bounds.z;
    this.sky.visible = f > 0.001 && inside;
    const m = this.moving.value(now);
    this.amber.visible = m > 0.001;
    this.amber.material.color.setRGB(1, 0.69, 0.13).multiplyScalar(0.28 * m);
  }

  /** Rebuild the wedge for the current opening: the sun slants in, so the floor patch reaches deeper
   * the higher the door is. */
  private updateWedge(open: number, k: number): void {
    this.wedge.visible = k > 0.001;
    if (!this.wedge.visible) return;
    const h = Math.max(0.05, open * this.height);
    const depth = 1.5 + 6.5 * open;
    const spread = 0.6 + 1.2 * open;
    const v = (x: number, y: number, z: number) => P(x, y, z);
    const BL = v(this.x0, 0.01, 0.12);
    const BR = v(this.x1, 0.01, 0.12);
    const TL = v(this.x0, h, 0.12);
    const TR = v(this.x1, h, 0.12);
    const FL = v(this.x0 - spread, 0.01, depth);
    const FR = v(this.x1 + spread, 0.01, depth);
    const tris: [THREE.Vector3, number][] = [
      [TL, 0], [TR, 0], [FR, 1], [TL, 0], [FR, 1], [FL, 1], // top sheet
      [BL, 0], [TL, 0], [FL, 1], // left side
      [BR, 0], [FR, 1], [TR, 0], // right side
      [BL, 0], [FR, 1], [BR, 0], [BL, 0], [FL, 1], [FR, 1], // floor patch
    ];
    const pos = this.wedge.geometry.attributes.position as THREE.BufferAttribute;
    const dep = this.wedge.geometry.attributes.aDepth as THREE.BufferAttribute;
    tris.forEach(([p, d], i) => {
      pos.setXYZ(i, p.x, p.y, p.z);
      dep.setX(i, d);
    });
    pos.needsUpdate = dep.needsUpdate = true;
    this.wedge.material.uniforms.uAmount.value = k;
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
    // A low curve so light leaks in under a door that is barely up (9.5 garage preview).
    const k = Math.pow(open, 0.6);
    this.wash.visible = this.apron.visible = k > 0.001;
    this.wash.material.color.setRGB(0.42, 0.5, 0.62).multiplyScalar(k * 0.4);
    this.wash.scale.set(1, 0.35 + 0.65 * k, 1);
    this.wash.position.z = -(0.0 + 4 * (0.35 + 0.65 * k));
    this.apron.material.color.setRGB(0.5, 0.58, 0.7).multiplyScalar(k * 0.2);
    this.updateWedge(open, k);
    this.sky.material.color.setRGB(1, 1, 1).multiplyScalar(0.25 + 0.75 * k);
    if (this.light) {
      const h = Math.max(0.01, open * this.height);
      this.light.height = h;
      this.light.position.y = h / 2;
      this.light.intensity = 4.5 * k;
    }
  }
}

/** 0..1 fade with a fixed 0.3 s smooth ramp, driven by the clock. */
class Fade01 {
  private from = 0;
  private to = 0;
  private t0 = -1e9;
  set(on: boolean, now = clock.now): void {
    const v = on ? 1 : 0;
    if (v === this.to) return;
    this.from = this.value(now);
    this.to = v;
    this.t0 = now;
    clock.wake(now + 0.3);
  }
  value(now = clock.now): number {
    return this.from + (this.to - this.from) * smooth((now - this.t0) / 0.3);
  }
}

/** Vertices of the daylight wedge: top sheet, two sides, floor patch. */
const WEDGE_VERTS = 18;

/** Additive daylight volume, brightest at the opening and fading into the room. */
function wedgeMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uAmount: { value: 0 } },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      attribute float aDepth;
      varying float vDepth;
      void main() { vDepth = aDepth; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      varying float vDepth;
      uniform float uAmount;
      void main() {
        float a = pow(clamp(1.0 - vDepth, 0.0, 1.0), 1.6) * uAmount;
        gl_FragColor = vec4(vec3(0.78, 0.86, 1.0) * a * 0.075, 1.0);
      }`,
  });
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

/** Piecewise linear through [t, value] stops (t ascending), like a canvas gradient. */
function ramp(stops: readonly (readonly [number, number])[], t: number): number {
  if (t <= stops[0][0]) return stops[0][1];
  for (let i = 1; i < stops.length; i++) {
    const [t1, v1] = stops[i];
    if (t <= t1) {
      const [t0, v0] = stops[i - 1];
      return v0 + ((v1 - v0) * (t - t0)) / (t1 - t0);
    }
  }
  return stops[stops.length - 1][1];
}

/** Sky stops from the top down (sRGB bytes): deep blue, pale at 55 %, near white at the bottom. */
const SKY = [[0, [0x6f, 0x8f, 0xbf]], [0.55, [0xc9, 0xd9, 0xee]], [1, [0xe9, 0xee, 0xf5]]] as const;
const FADE = [[0, 1], [0.35, 0.45], [1, 0]] as const;
const EDGES = [[0, 0], [0.18, 1], [0.82, 1], [1, 0]] as const;

/** Computed in code, not on a 2D canvas (see computedTexture in fx.ts). */
function gradientTexture(kind: 'wash' | 'apron' | 'sky'): THREE.Texture {
  if (kind === 'sky') {
    const sky = [0, 1, 2].map((k) => SKY.map(([t, c]) => [t, c[k] / 255] as const));
    return computedTexture(64, 128, (_u, v) => [ramp(sky[0], 1 - v), ramp(sky[1], 1 - v), ramp(sky[2], 1 - v), 1], THREE.SRGBColorSpace);
  }
  // Flat planes: v = 1 points into the building, so the wash is bright at v = 0; the apron at v = 1.
  // The sides fade out over the outer 18 %.
  return computedTexture(64, 128, (u, v) => [1, 1, 1, ramp(FADE, kind === 'wash' ? v : 1 - v) * ramp(EDGES, u)], THREE.SRGBColorSpace);
}
