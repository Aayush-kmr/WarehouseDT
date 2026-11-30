// Easter eggs (docs/design.md 9.6): car rev, comfy couch, shake for party, toy diorama. All visual and
// haptic only: nothing here touches the state store or sends a service intent. Each sends `egg` when it
// starts and ends, and the haptics the table lists. Every animation reads the one clock.
import * as THREE from 'three';
import type { EggName, HapticStyle, Outbound } from './bridge';
import type { Layout } from './types';
import type { CameraRig } from './camera';
import type { Look } from './look';
import type { DeviceView } from './scene/devices';
import { REV_S, type CarRig } from './scene/cars';
import { clock, easeInOut, easeOut, smooth, Spring } from './clock';
import { P } from './scene/coords';
import { radialTexture, softRectTexture } from './scene/fx';

export interface EggEnv {
  send(msg: Outbound): void;
  reduceMotion(): boolean;
  layout(): Layout;
  rig: CameraRig;
  look: Look;
  cars(): CarRig[];
  views(): DeviceView[];
  /** Tilt-shift blur amount (0..1) and the screen y (0..1, up) of the sharp band. */
  tiltShift(amount: number, focusY: number): void;
}

const TRIPLE_TAP_S = 1.2;
// Comfy couch.
const COUCH_S = 2.8;
const STAGGER_S = 0.06;
const SPARKLES = 22;
// Party.
const BALL_LOWER_S = 1.2;
const PARTY_S = 8; // rainbow chase and spots
const BALL_RISE_S = 1.2;
const FADE_RM_S = 0.4;
const BALL_R = 0.3;
// Diorama.
const LIFT_M = 2.6;
const TILT_MAX = (8 * Math.PI) / 180;
const LIFT_SPRING = { response: 0.7, damping: 0.72 };
const LAND_SPRING = { response: 0.38, damping: 0.5 };

/** Shared by the couch, cushion, plant and string light shader patches. */
const couchU = {
  uCouchT: { value: -10 },
  uCouchMotion: { value: 1 },
  uWaveX: { value: new THREE.Vector2(7, 12.4) },
};

export class Eggs {
  readonly ground = new THREE.Group();
  private taps = new Map<CarRig, number[]>();
  private revs: { rig: CarRig; end: number }[] = [];
  private couchT0 = -1e9;
  private couchActive = false;
  private sparkles?: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private ball = new THREE.Group();
  private ballMesh?: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  private rod?: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  private party?: { t0: number; stopAt: number; end: number; reduce: boolean; dropFrom: number; early: boolean };
  private dio?: { t0: number; landing: boolean; landT0: number; hit: boolean; lift: Spring; reduce: boolean; tilt: { x: number; z: number } };
  private shadow: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private table: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private pose = new THREE.Matrix4();
  /** What the comfy couch found in the model (debug and the report). */
  couchPieces: Record<string, number> = {};

  constructor(private env: EggEnv) {
    this.ground.name = 'ground';
    this.ground.matrixAutoUpdate = false;
    this.shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({ map: shadowTexture(), transparent: true, depthWrite: false, toneMapped: false, opacity: 0, fog: false }),
    );
    this.shadow.rotation.x = -Math.PI / 2;
    this.shadow.renderOrder = -1;
    this.shadow.visible = false;
    // A soft pool of light on the canvas, so the shadow reads against the dark background.
    this.table = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({ map: radialTexture(), color: 0x000000, transparent: true, depthWrite: false, toneMapped: false, blending: THREE.AdditiveBlending, fog: false }),
    );
    this.table.rotation.x = -Math.PI / 2;
    this.table.renderOrder = -2;
    this.table.visible = false;
    this.ground.add(this.table, this.shadow);
  }

  // --- Setup ---------------------------------------------------------------------------------------

  /**
   * Call before the Look patches materials and before shaders compile: tags the couch, cushion, plant
   * and string light vertices and patches their materials, then builds the disco ball and sparkles.
   */
  build(root: THREE.Object3D, scene: THREE.Scene): void {
    const layout = this.env.layout();
    const { width: W, length: L, height: H } = layout.building;
    this.shadow.scale.set(W * 1.25, L * 1.18, 1);
    this.shadow.position.copy(P(W / 2, -0.015, L / 2));
    this.env.look.uniforms.uDiscoBox.value.set(-0.35, -L - 0.35, W + 0.35, 0.35);
    this.table.scale.set(W * 3.2, L * 2.6, 1);
    this.table.position.copy(P(W / 2, -0.018, L / 2));
    root.updateMatrixWorld(true);
    this.couchPieces = prepareCouch(root, layout);
    const cave = layout.zones.find((z) => z.id === 'man_cave')?.rect ?? [W * 0.6, 0, W, L * 0.27];
    couchU.uWaveX.value.set(cave[0] - 0.2, cave[2] + 0.4);

    // Disco ball: a faceted mirror ball on a thin rod, hung over the man cave (hidden until the party).
    const c = P((cave[0] + cave[2]) / 2, 0, (cave[1] + cave[3]) / 2);
    this.ball.position.set(c.x, H - 0.06, c.z);
    const ballMat = new THREE.MeshStandardMaterial({ color: 0xe6ecf5, metalness: 1, roughness: 0.16, flatShading: true, envMapIntensity: 2.4, emissive: 0x1a1d24, transparent: true });
    this.ballMesh = new THREE.Mesh(new THREE.IcosahedronGeometry(BALL_R, 3), ballMat);
    this.ballMesh.name = 'disco_ball';
    const rodMat = new THREE.MeshStandardMaterial({ color: 0x2a2c30, metalness: 0.6, roughness: 0.4, transparent: true });
    this.rod = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 1, 6), rodMat);
    this.rod.name = 'disco_rod';
    this.ball.add(this.ballMesh, this.rod);
    this.ball.visible = false;
    scene.add(this.ball);

    // Warm sparkles drifting up from the couch.
    const couch = layout.furniture.find((f) => f.type === 'u_couch');
    const r = couch?.rect ?? [cave[0], cave[1], cave[2], cave[3]];
    const seeds = new Float32Array(SPARKLES * 3);
    const pos = new Float32Array(SPARKLES * 3);
    for (let i = 0; i < SPARKLES; i++) {
      const h = (k: number) => fract(Math.sin((i + 1) * (12.9898 + k * 7.13)) * 43758.5453);
      const p = P(r[0] + 0.4 + h(1) * (r[2] - r[0] - 0.6), 0.5 + h(2) * 0.35, r[1] + 0.3 + h(3) * (r[3] - r[1] - 0.6));
      p.toArray(pos, i * 3);
      seeds[i * 3] = h(4); // birth
      seeds[i * 3 + 1] = h(5); // size
      seeds[i * 3 + 2] = h(6) * Math.PI * 2; // sway phase
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 3));
    this.sparkles = new THREE.Points(geo, sparkleMaterial());
    this.sparkles.frustumCulled = false;
    this.sparkles.visible = false;
    this.sparkles.renderOrder = 9;
    scene.add(this.sparkles);
  }

  // --- Triggers ------------------------------------------------------------------------------------

  /** A tap on a car: three on the same car within 1.2 s rev it. */
  carTap(rig: CarRig, now = clock.now): void {
    const list = (this.taps.get(rig) ?? []).filter((t) => now - t <= TRIPLE_TAP_S);
    list.push(now);
    for (const [other] of this.taps) if (other !== rig) this.taps.delete(other);
    this.taps.set(rig, list);
    if (list.length >= 3) {
      this.taps.delete(rig);
      this.carRev(rig, now);
    }
  }

  /** Car rev (9.6), with the car's flavor and a 3 s cooldown. */
  carRev(rig: CarRig, now = clock.now): boolean {
    if (!rig.rev(now)) return false;
    rig.reduceMotion = this.env.reduceMotion();
    this.revs.push({ rig, end: now + REV_S });
    this.egg('car_rev', true);
    if (rig.flavor === 'taycan') this.haptic('soft', 2, 90);
    else this.haptic('heavy', 3, 90);
    return true;
  }

  /** Comfy couch (9.6): long press 0.6 s on the couch. */
  couch(now = clock.now): void {
    if (this.couchActive) return;
    this.couchT0 = now;
    this.couchActive = true;
    clock.wake(now);
    this.egg('comfy_couch', true);
    this.haptic('soft');
  }

  /** Shake for party (9.6); shaking again ends it early. */
  shake(now = clock.now): void {
    const p = this.party;
    if (p && now < p.end) {
      if (now < p.stopAt) {
        // End early: the ball rises from wherever it is (or fades with Reduce Motion).
        p.dropFrom = this.ballDrop(p, now);
        p.stopAt = now;
        p.early = true;
        p.end = now + (p.reduce ? FADE_RM_S : BALL_RISE_S);
      }
      return;
    }
    const reduce = this.env.reduceMotion();
    // The rainbow chase runs 8 s from the shake (the ball lowers during its first 1.2 s), then the ball rises.
    const stopAt = now + PARTY_S;
    this.party = { t0: now, stopAt, end: stopAt + (reduce ? FADE_RM_S : BALL_RISE_S), reduce, dropFrom: 1, early: false };
    clock.wake(now);
    this.egg('party', true);
    this.haptic('success');
  }

  /** 0 (up at the ceiling) .. 1 (hanging): lowers over 1.2 s, rises after the party. */
  private ballDrop(p: NonNullable<Eggs['party']>, now: number): number {
    if (p.reduce) return 1;
    if (now >= p.stopAt) return p.dropFrom * (1 - easeInOut((now - p.stopAt) / BALL_RISE_S));
    return easeOut((now - p.t0) / BALL_LOWER_S);
  }

  get dioramaUp(): boolean {
    return !!this.dio && !this.dio.landing;
  }

  /** Toy diorama (9.6): pinch out past the overview and hold. */
  dioramaLift(now = clock.now): void {
    if (this.dio && !this.dio.landing) return;
    const lift = new Spring(this.dio ? this.lifted(now) : 0);
    lift.set(LIFT_M, LIFT_SPRING.response, LIFT_SPRING.damping, now);
    this.dio = { t0: now, landing: false, landT0: 0, hit: false, lift, reduce: this.env.reduceMotion(), tilt: { x: 0, z: 0 } };
    this.env.rig.diorama = true;
    this.env.rig.stopMomentum();
    if (!this.wasDio) this.egg('diorama', true);
    this.wasDio = true;
    this.haptic('light');
  }
  private wasDio = false;

  /** Tap anywhere or pinch in: the model drops back with a bounce. */
  dioramaLand(now = clock.now): void {
    const d = this.dio;
    if (!d || d.landing) return;
    const h = this.lifted(now);
    d.lift = new Spring(h);
    d.lift.set(0, LAND_SPRING.response, LAND_SPRING.damping, now);
    d.landing = true;
    d.landT0 = now;
    d.hit = false;
    this.env.rig.diorama = false;
    // Back to the tab's framing as it lands, so the toy settles where it was picked up.
    this.env.rig.recenter();
  }

  private lifted(now: number): number {
    const d = this.dio;
    if (!d) return 0;
    const x = d.lift.value(now);
    return d.landing ? Math.abs(x) : x;
  }

  /** Drop every egg at once, without messages (staged shots and clips start clean). */
  reset(): void {
    this.taps.clear();
    this.revs = [];
    for (const c of this.env.cars()) c.resetRev();
    this.couchActive = false;
    this.couchT0 = -1e9;
    this.party = undefined;
    this.dio = undefined;
    this.wasDio = false;
    this.env.rig.diorama = false;
    this.update(clock.now);
    clock.wake();
  }

  /** Render on demand: an egg is animating (the toy diorama floats for as long as it is up). */
  busy(now = clock.now): boolean {
    const a = this.active(now);
    return a.car_rev || a.comfy_couch || a.party || a.diorama;
  }

  /** Which eggs are running (debug and tests). */
  active(now = clock.now): Record<EggName, boolean> {
    return {
      car_rev: this.revs.length > 0,
      comfy_couch: this.couchActive,
      party: !!this.party && now < this.party.end,
      diorama: !!this.dio,
    };
  }

  // --- Per frame -------------------------------------------------------------------------------------

  update(now: number): void {
    const reduce = this.env.reduceMotion();
    // Car rev ends.
    for (const r of [...this.revs]) {
      if (now >= r.end) {
        this.revs.splice(this.revs.indexOf(r), 1);
        this.egg('car_rev', false);
      }
    }

    // Comfy couch: cushions bounce one after another, string lights twinkle in a wave, plants wiggle,
    // warm sparkles drift up. Reduce Motion: the string lights twinkle only.
    const ct = now - this.couchT0;
    couchU.uCouchT.value = this.couchActive ? ct : -10;
    couchU.uCouchMotion.value = reduce ? 0 : 1;
    if (this.sparkles) {
      this.sparkles.visible = this.couchActive && !reduce && ct < COUCH_S;
      this.sparkles.material.uniforms.uT.value = ct;
    }
    if (this.couchActive && ct >= COUCH_S) {
      this.couchActive = false;
      this.egg('comfy_couch', false);
    }

    this.updateParty(now, reduce);
    this.updateDiorama(now);
  }

  private updateParty(now: number, reduce: boolean): void {
    const look = this.env.look.uniforms;
    const p = this.party;
    const views = this.env.views();
    if (!p || now >= p.end) {
      if (p) {
        this.party = undefined;
        this.egg('party', false);
      }
      this.ball.visible = false;
      look.uDisco.value = 0;
      for (const v of views) v.party?.(0, 0, 0);
      return;
    }
    const t = now - p.t0;
    const H = this.env.layout().building.height;
    const hang = 3.15;
    const top = H - 0.06;
    const drop = this.ballDrop(p, now);
    let opacity = 1;
    let chase: number;
    let spots: number;
    if (p.reduce) {
      // Appears and disappears with a fade; spots don't move.
      opacity = smooth(t / FADE_RM_S) * (1 - smooth((now - p.stopAt) / FADE_RM_S));
      chase = spots = opacity;
    } else {
      // The chase and spots fade out just before the ball rises (at once on an early end).
      const lead = p.early ? 0 : 0.6;
      chase = smooth(t / 0.4) * (1 - smooth((now - p.stopAt + lead) / 0.6));
      spots = smooth((t - 0.5) / 0.7) * (1 - smooth((now - p.stopAt + (p.early ? 0 : 0.2)) / 0.7));
    }
    const len = Math.max(0.02, drop * (top - hang - BALL_R));
    this.ball.visible = true;
    this.rod!.scale.y = len;
    this.rod!.position.y = -len / 2;
    this.ballMesh!.position.y = -len - BALL_R * 0.9;
    const spin = reduce || p.reduce ? 0.4 : t * 0.9;
    this.ballMesh!.rotation.y = spin;
    // Both stay transparent at full opacity: toggling it would build a new pipeline mid-party (a long frame).
    for (const m of [this.ballMesh!.material, this.rod!.material]) m.opacity = opacity;
    this.ballMesh!.updateWorldMatrix(true, false);
    this.ballMesh!.getWorldPosition(look.uDiscoPos.value);
    look.uDiscoSpin.value = spin;
    look.uDisco.value = spots;
    // Model lights and the strip: a rainbow chase (static hues with Reduce Motion).
    const time = reduce || p.reduce ? 0 : t;
    views.forEach((v, i) => v.party?.(chase, (((time * 0.35 + i * 0.27) % 1) + 1) % 1, time));
  }

  private updateDiorama(now: number): void {
    const d = this.dio;
    const rig = this.env.rig;
    if (!d) {
      rig.setPose(undefined);
      this.ground.matrix.identity();
      this.ground.matrixWorldNeedsUpdate = true;
      this.shadow.visible = false;
      this.table.visible = false;
      this.env.tiltShift(0, 0.5);
      return;
    }
    const layout = this.env.layout();
    const { width: W, length: L, height: H } = layout.building;
    let h = this.lifted(now);
    const t = now - d.t0;
    // Float and tilt with the phone (8 degrees at most); Reduce Motion lifts without either.
    const motion = !d.reduce;
    const tilt = rig.tiltAmount();
    const up = d.landing ? 1 - smooth((now - d.landT0) / 0.35) : smooth(t / 0.5);
    let tx = 0;
    let tz = 0;
    if (motion) {
      h += 0.12 * Math.sin((t / 3.2) * Math.PI * 2) * up;
      tx = (tilt.pitch * TILT_MAX + 0.012 * Math.sin(t * 0.9)) * up;
      tz = (-tilt.roll * TILT_MAX + 0.01 * Math.sin(t * 0.7 + 1)) * up;
    }
    if (d.landing) {
      if (!d.hit && now - d.landT0 > 0.05 && d.lift.value(now) <= 0.02) {
        d.hit = true;
        this.haptic('rigid');
      }
      const x = d.lift.value(now);
      if (Math.abs(x) < 0.003 && now - d.landT0 > 0.6) {
        this.dio = undefined;
        this.wasDio = false;
        this.egg('diorama', false);
        this.updateDiorama(now);
        return;
      }
    }
    const c = P(W / 2, H / 2, L / 2);
    this.pose
      .makeTranslation(0, h, 0)
      .multiply(new THREE.Matrix4().makeTranslation(c.x, c.y, c.z))
      .multiply(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(tx, 0, tz)))
      .multiply(new THREE.Matrix4().makeTranslation(-c.x, -c.y, -c.z));
    rig.setPose(this.pose);
    this.ground.matrix.copy(rig.groundMatrix);
    this.ground.matrixWorldNeedsUpdate = true;
    const k = THREE.MathUtils.clamp(h / LIFT_M, 0, 1.2);
    this.shadow.visible = this.table.visible = k > 0.005;
    this.shadow.material.opacity = 0.85 * Math.min(1, k);
    this.table.material.color.setRGB(0.05, 0.065, 0.1).multiplyScalar(Math.min(1, k));
    // Higher means a larger, softer shadow.
    const s = 0.95 + 0.2 * k;
    this.shadow.scale.set(W * 1.25 * s, L * 1.18 * s, 1);
    // Sharp band around the band center, where the model floats.
    const b = rig.band();
    const Hpx = Math.max(1, window.innerHeight);
    this.env.tiltShift(Math.min(1, k) * 0.9, 1 - (b.top + (Hpx - b.top - b.bottom) / 2) / Hpx);
  }

  // --- Messages --------------------------------------------------------------------------------------

  private egg(name: EggName, active: boolean): void {
    this.env.send({ type: 'egg', name, active });
  }

  private haptic(style: HapticStyle, count?: number, interval?: number): void {
    this.env.send(count ? { type: 'haptic', style, count, interval } : { type: 'haptic', style });
  }
}

const fract = (x: number) => x - Math.floor(x);

/** Soft rounded-rectangle shadow for the lifted building. */
function shadowTexture(): THREE.Texture {
  const t = softRectTexture(256, { x: 44, y: 40, w: 168, h: 176, r: 30 }, 22, 0.9);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function sparkleMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uT: { value: 0 }, uMap: { value: radialTexture() } },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      attribute vec3 aSeed;
      uniform float uT;
      varying float vA;
      void main() {
        float age = uT - aSeed.x * 0.9;
        float life = 1.6 + aSeed.y * 0.6;
        float k = clamp(age / life, 0.0, 1.0);
        vec3 p = position + vec3(sin(age * 2.2 + aSeed.z) * 0.12, 1.3 * k, cos(age * 1.7 + aSeed.z) * 0.1);
        vA = age > 0.0 && age < life ? smoothstep(0.0, 0.15, k) * (1.0 - smoothstep(0.6, 1.0, k)) * (0.75 + 0.25 * sin(age * 18.0 + aSeed.z)) : 0.0;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = (0.07 + 0.05 * aSeed.y) * projectionMatrix[1][1] * 1400.0 / -mv.z;
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      varying float vA;
      void main() {
        float a = texture2D(uMap, gl_PointCoord).a;
        gl_FragColor = vec4(vec3(1.0, 0.72, 0.38) * 3.0 * a * vA, 1.0);
      }`,
  });
}

// --- Comfy couch shader patches --------------------------------------------------------------------

const SPRING_GLSL = /* glsl */ `
// Impulse response of spring(0.35, 0.5) normalized to a first peak of 1.
float couchSpring(float t) {
  if (t <= 0.0) return 0.0;
  float w = 17.952;
  float wd = 15.547;
  return exp(-0.5 * w * t) * sin(wd * t) / 0.4706;
}`;

/**
 * Tags the couch pieces (velvet seats and backrests), cushions and pouf (soft_fabric), plants and the
 * warm string lights with per-vertex egg data, and patches their materials once (no extra draws).
 *   aBounce: (delay s, kind 1 seat squash | 2 cushion hop | 3 backrest, piece bottom y, piece height)
 *   aWiggle: (plant base y, plant height, phase)
 */
function prepareCouch(root: THREE.Object3D, layout: Layout): Record<string, number> {
  const couch = layout.furniture.find((f) => f.type === 'u_couch');
  const rect = couch?.rect ?? [9, 0.6, 11.8, 4.2];
  // Path along the U (open toward -x): one arm, the base, the other arm. Cushions bounce in this order.
  const [x0, z0, x1, z1] = rect;
  const path: [number, number][] = [
    [x0, z0],
    [x1, z0],
    [x1, z1],
    [x0, z1],
  ];
  const along = (lx: number, lz: number): number => {
    let best = Infinity;
    let s = 0;
    let acc = 0;
    for (let i = 0; i < path.length - 1; i++) {
      const [ax, az] = path[i];
      const [bx, bz] = path[i + 1];
      const dx = bx - ax;
      const dz = bz - az;
      const len = Math.hypot(dx, dz);
      const u = THREE.MathUtils.clamp(((lx - ax) * dx + (lz - az) * dz) / (len * len), 0, 1);
      const d = Math.hypot(ax + dx * u - lx, az + dz * u - lz);
      if (d < best) {
        best = d;
        s = acc + u * len;
      }
      acc += len;
    }
    return s;
  };
  const inCouch = (lx: number, lz: number) => lx > x0 - 0.8 && lx < x1 + 0.2 && lz > z0 - 0.2 && lz < z1 + 0.2;

  const meshes = (matName: string) => {
    const out: THREE.Mesh[] = [];
    root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && !Array.isArray(m.material) && (m.material as THREE.Material).name === matName) out.push(m);
    });
    return out;
  };

  // Pieces that bounce, collected over both materials so the stagger runs across all of them.
  type Piece = { mesh: THREE.Mesh; verts: number[]; kind: number; ymin: number; h: number; s: number };
  const pieces: Piece[] = [];
  for (const [mat, isVelvet] of [
    ['velvet', true],
    ['soft_fabric', false],
  ] as const) {
    for (const mesh of meshes(mat)) {
      const world = worldPositions(mesh);
      const comps = components(mesh.geometry, world);
      for (const verts of comps) {
        const box = new THREE.Box3();
        for (const i of verts) box.expandByPoint(new THREE.Vector3(world[i * 3], world[i * 3 + 1], world[i * 3 + 2]));
        const size = box.getSize(new THREE.Vector3());
        const c = box.getCenter(new THREE.Vector3());
        const lx = c.x;
        const lz = -c.z;
        if (!inCouch(lx, lz) && isVelvet) continue;
        let kind = 0;
        if (isVelvet) kind = box.max.y < 0.55 ? 1 : 3;
        else {
          const maxDim = Math.max(size.x, size.y, size.z);
          if (box.min.y > 0.3 && maxDim > 0.3 && maxDim < 0.6) kind = 2; // throw pillow
          else if (box.min.y < 0.06 && size.y > 0.2 && maxDim < 0.7) kind = 1; // pouf
        }
        if (!kind) continue;
        pieces.push({ mesh, verts, kind, ymin: box.min.y, h: Math.max(0.05, size.y), s: kind === 1 && !isVelvet ? 99 : along(lx, lz) });
      }
    }
  }
  // Seats and cushions bounce one after another along the U; backrests follow their nearest seat.
  const order = pieces.filter((p) => p.kind !== 3).sort((a, b) => a.s - b.s);
  const delayOf = new Map<Piece, number>();
  order.forEach((p, i) => delayOf.set(p, i * STAGGER_S));
  for (const p of pieces.filter((q) => q.kind === 3)) {
    const near = order.reduce((a, b) => (Math.abs(b.s - p.s) < Math.abs(a.s - p.s) ? b : a), order[0]);
    delayOf.set(p, (delayOf.get(near) ?? 0) + 0.02);
  }
  const byMesh = new Map<THREE.Mesh, Piece[]>();
  for (const p of pieces) byMesh.set(p.mesh, [...(byMesh.get(p.mesh) ?? []), p]);
  for (const [mesh, list] of byMesh) {
    const n = mesh.geometry.attributes.position.count;
    const data = new Float32Array(n * 4);
    for (const p of list) for (const i of p.verts) data.set([delayOf.get(p) ?? 0, p.kind, p.ymin, p.h], i * 4);
    mesh.geometry.setAttribute('aBounce', new THREE.BufferAttribute(data, 4));
    patchBounce(mesh.material as THREE.MeshStandardMaterial);
  }

  // Plants: each wiggles from its base (three plants in the man cave, matched by position).
  const plants = plantSpots(layout);
  for (const mesh of meshes('plant')) {
    const world = worldPositions(mesh);
    const n = mesh.geometry.attributes.position.count;
    const data = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const x = world[i * 3];
      const z = -world[i * 3 + 2];
      const p = plants.find((q) => Math.hypot(q.x - x, q.z - z) < q.r);
      if (p) data.set([p.y, p.h, p.phase], i * 3);
    }
    mesh.geometry.setAttribute('aWiggle', new THREE.BufferAttribute(data, 3));
    patchWiggle(mesh.material as THREE.MeshStandardMaterial);
  }

  // String lights (and the lamp and cove, which share the material, below 1.7 m are left alone).
  for (const mesh of meshes('warm_glow')) patchTwinkle(mesh.material as THREE.MeshStandardMaterial);
  const count = (k: number) => pieces.filter((p) => p.kind === k).length;
  return { seats: count(1), cushions: count(2), backrests: count(3), plants: plants.length };
}

/** Plant positions as the Blender script places them (model/build_warehouse.py, build_decor). */
function plantSpots(layout: Layout): { x: number; z: number; y: number; h: number; r: number; phase: number }[] {
  const zone = layout.zones.find((z) => z.id === 'man_cave');
  if (!zone) return [];
  const [zx0, zy0, zx1, zy1] = zone.rect;
  const out = [
    { x: zx0 + 0.45, z: zy0 + 0.45, y: 0.12, h: 1.4, r: 0.75, phase: 0 },
    { x: zx1 - 0.35, z: zy1 - 0.35, y: 0.12, h: 1.0, r: 0.6, phase: 2.1 },
  ];
  const stand = layout.furniture.find((f) => f.type === 'tv_stand');
  if (stand?.center && stand.size) {
    const h = stand.height ?? 0.55;
    out.push({ x: stand.center[0], z: stand.center[1] - stand.size[1] / 2 + 0.16, y: h + 0.06, h: 0.35, r: 0.25, phase: 4.2 });
  }
  return out;
}

function worldPositions(mesh: THREE.Mesh): Float32Array {
  const pos = mesh.geometry.attributes.position as THREE.BufferAttribute;
  const out = new Float32Array(pos.count * 3);
  const v = new THREE.Vector3();
  mesh.updateWorldMatrix(true, false);
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
    v.toArray(out, i * 3);
  }
  return out;
}

/** Connected pieces of a mesh: triangles joined by shared vertices, welded by position (2 mm). */
function components(geo: THREE.BufferGeometry, world: Float32Array): number[][] {
  const n = geo.attributes.position.count;
  const parent = new Int32Array(n).map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };
  const join = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[ra] = rb;
  };
  const weld = new Map<string, number>();
  for (let i = 0; i < n; i++) {
    const key = `${Math.round(world[i * 3] * 500)},${Math.round(world[i * 3 + 1] * 500)},${Math.round(world[i * 3 + 2] * 500)}`;
    const j = weld.get(key);
    if (j === undefined) weld.set(key, i);
    else join(i, j);
  }
  const idx = geo.index;
  if (idx) for (let t = 0; t < idx.count; t += 3) {
    join(idx.getX(t), idx.getX(t + 1));
    join(idx.getX(t), idx.getX(t + 2));
  }
  const groups = new Map<number, number[]>();
  for (let i = 0; i < n; i++) {
    const r = find(i);
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r)!.push(i);
  }
  return [...groups.values()];
}

function chainPatch(mat: THREE.MeshStandardMaterial, key: string, fn: (shader: THREE.WebGLProgramParametersWithUniforms) => void): void {
  const prev = mat.onBeforeCompile;
  const prevKey = mat.customProgramCacheKey();
  mat.onBeforeCompile = (shader, r) => {
    prev.call(mat, shader, r);
    Object.assign(shader.uniforms, couchU);
    fn(shader);
  };
  mat.customProgramCacheKey = () => `${prevKey}|${key}`;
  mat.needsUpdate = true;
}

const COUCH_UNIFORMS = 'uniform float uCouchT;\nuniform float uCouchMotion;\nuniform vec2 uWaveX;';

function patchBounce(mat: THREE.MeshStandardMaterial): void {
  chainPatch(mat, 'couch_bounce', (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>\nattribute vec4 aBounce;\n${COUCH_UNIFORMS}\n${SPRING_GLSL}`).replace(
      '#include <project_vertex>',
      /* glsl */ `
      if (uCouchMotion > 0.5 && aBounce.y > 0.5) {
        float bt = uCouchT - aBounce.x;
        if (bt > 0.0 && bt < 1.6) {
          float b = couchSpring(bt);
          vec3 ew = (modelMatrix * vec4(transformed, 1.0)).xyz;
          float rel = clamp((ew.y - aBounce.z) / aBounce.w, 0.0, 1.0);
          vec3 d = vec3(0.0);
          if (aBounce.y < 1.5) d.y = -b * 0.26 * aBounce.w * rel;           // seat squash
          else if (aBounce.y < 2.5) d.y = b * 0.14 - max(-b, 0.0) * 0.1 * aBounce.w * rel; // cushion hop
          else d.y = -b * 0.05 * aBounce.w * rel;                          // backrest
          transformed += inverse(mat3(modelMatrix)) * d;
        }
      }
      #include <project_vertex>`,
    );
  });
}

function patchWiggle(mat: THREE.MeshStandardMaterial): void {
  chainPatch(mat, 'plant_wiggle', (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>\nattribute vec3 aWiggle;\n${COUCH_UNIFORMS}`).replace(
      '#include <project_vertex>',
      /* glsl */ `
      if (uCouchMotion > 0.5 && aWiggle.y > 0.0) {
        float wt = uCouchT - 0.15 - aWiggle.z * 0.04;
        if (wt > 0.0 && wt < 2.0) {
          vec3 ew = (modelMatrix * vec4(transformed, 1.0)).xyz;
          float rel = clamp((ew.y - aWiggle.x) / aWiggle.y, 0.0, 1.0);
          float sw = sin(wt * 15.0 + aWiggle.z) * exp(-wt * 2.4) * rel * rel * 0.07 * aWiggle.y;
          transformed += inverse(mat3(modelMatrix)) * vec3(sw, 0.0, sw * 0.6 * cos(aWiggle.z));
        }
      }
      #include <project_vertex>`,
    );
  });
}

function patchTwinkle(mat: THREE.MeshStandardMaterial): void {
  chainPatch(mat, 'string_twinkle', (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vEggWorld;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvEggWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vEggWorld;\n${COUCH_UNIFORMS}`).replace(
      '#include <emissivemap_fragment>',
      /* glsl */ `#include <emissivemap_fragment>
      if (uCouchT > 0.0 && uCouchT < ${COUCH_S.toFixed(1)} && vEggWorld.y > 1.7) {
        float on = smoothstep(0.0, 0.25, uCouchT) * (1.0 - smoothstep(${(COUCH_S - 0.6).toFixed(1)}, ${COUCH_S.toFixed(1)}, uCouchT));
        float front = mix(uWaveX.x, uWaveX.y, uCouchT / 1.8);
        float dx = (vEggWorld.x - front) / 0.55;
        float wave = uCouchMotion * exp(-dx * dx);
        float seed = fract(sin(dot(floor(vEggWorld.xz * 3.6), vec2(12.9898, 78.233))) * 43758.5453);
        float tw = 0.5 + 0.5 * sin(uCouchT * 19.0 + seed * 40.0);
        totalEmissiveRadiance *= 1.0 + (wave * 2.2 + tw * 0.9) * on - 0.35 * (1.0 - tw) * on;
      }`,
    );
  });
}
