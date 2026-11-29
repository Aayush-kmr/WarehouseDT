import * as THREE from 'three';
import type { Layout } from './types';
import type { CameraPreset } from './bridge';
import { clock, cubicBezier, Spring } from './clock';
import { P } from './scene/coords';

// Framing rules (docs/design.md 2.2, 2.4, 4 and 5.1).
export const MARGIN = 0.04; // of the visible band, kept clear on every side
const LIMIT = 1 - 2 * MARGIN; // NDC half-extent the fitted box may reach, relative to the band
export const FOV = 40; // vertical, full web view
export const TOP_FOV = 1; // the 2D view: a 1 degree lens from far away is orthographic to within 0.4%
const DEG = Math.PI / 180;
const DEFAULT_AZ = -35 * DEG; // from the front wall's outward normal toward the left: front-left corner
const DEFAULT_EL = 38 * DEG;
export const EL_MIN = 20 * DEG;
export const EL_MAX = 70 * DEG;
const ZOOM_MIN = 6; // meters, as seen through the 40 degree lens
const ZOOM_MAX = 40;
const DEVICE_SHARE = 0.4; // a focused device fills about 40% of the band height
const FLY_S = 0.9;
const RETURN_S = 0.7;
const ease = cubicBezier(0.32, 0.72, 0, 1);
const REFRAME = { response: 0.6, damping: 0.9 };
const REFRAME_REDUCED = { response: 0.6, damping: 1 };

/** Orbit view: the camera sits `dist` from `target` at azimuth `az` (0 = in front of the front wall,
 * positive toward +x) and elevation `el`, with vertical field of view `fov` (degrees). */
export interface View {
  target: THREE.Vector3;
  az: number;
  el: number;
  dist: number;
  fov: number;
}

export type Intent =
  | { kind: 'preset'; name: CameraPreset }
  | { kind: 'device'; point: THREE.Vector3; extent: number; az: number; el: number }
  | { kind: 'box'; box: THREE.Box3; az: number; el: number }
  | { kind: 'view'; view: View }
  | { kind: 'free' };

interface Flight {
  from: View;
  to: Intent;
  t0: number;
  dur: number;
}

export interface Band {
  top: number;
  bottom: number;
}

/**
 * Perspective camera whose principal point sits at the center of the visible band (lens shift), so
 * everything framed "in the middle" lands in the middle of the part of the web view the sheet leaves
 * uncovered. `shiftY` is in NDC.
 */
export class BandCamera extends THREE.PerspectiveCamera {
  shiftY = 0;
  override updateProjectionMatrix(): void {
    super.updateProjectionMatrix();
    if (this.shiftY === undefined) return; // called from the base constructor
    this.projectionMatrix.elements[9] = -this.shiftY;
    this.projectionMatrixInverse.copy(this.projectionMatrix).invert();
  }
}

const cloneView = (v: View): View => ({ target: v.target.clone(), az: v.az, el: v.el, dist: v.dist, fov: v.fov });

/**
 * Camera framing, presets, flights and touch gestures. Flights and the sheet reframe spring are pure
 * functions of the animation clock, so frozen-time shots land exactly where they should.
 */
export class CameraRig {
  readonly view: View = { target: new THREE.Vector3(), az: DEFAULT_AZ, el: DEFAULT_EL, dist: 40, fov: FOV };
  private intent: Intent = { kind: 'preset', name: 'overview' };
  private flight?: Flight;
  private layout!: Layout;
  private building = new THREE.Box3();
  private insetTop = new Spring(0);
  private insetBottom = new Spring(0);
  private restore?: Intent;
  reduceMotion = false;
  /** Called for a camera change under Reduce Motion: the new framing is applied behind a dissolve. */
  onCut?: (apply: () => void, seconds: number) => void;
  /** Double tap at CSS point (x, y). */
  onDoubleTap?: (x: number, y: number) => void;
  private gesture = new Gestures(this);

  constructor(
    readonly camera: BandCamera,
    readonly dom: HTMLElement,
  ) {
    this.gesture.attach(dom);
  }

  setLayout(layout: Layout): void {
    this.layout = layout;
    const { width: W, length: L, height: H } = layout.building;
    const t = 0.2;
    this.building.setFromPoints([P(-t, 0, -t), P(W + t, H + 0.14, L + t)]);
  }

  get buildingBox(): THREE.Box3 {
    return this.building;
  }

  get preset(): CameraPreset | undefined {
    return this.intent.kind === 'preset' ? this.intent.name : undefined;
  }

  get isTop(): boolean {
    return this.view.fov < 5;
  }

  get flying(): boolean {
    return !!this.flight;
  }

  get currentIntent(): Intent {
    return this.intent;
  }

  // --- Visible band ------------------------------------------------------------------------------

  /** Insets in CSS points; eased with the sheet spring (motion 3) unless `instant`. */
  setInsets(top: number, bottom: number, instant = false): void {
    const s = this.reduceMotion ? REFRAME_REDUCED : REFRAME;
    if (instant) {
      this.insetTop.snap(top);
      this.insetBottom.snap(bottom);
    } else {
      this.insetTop.set(top, s.response, s.damping);
      this.insetBottom.set(bottom, s.response, s.damping);
    }
  }

  /** Current (animated) band in CSS points. */
  band(now = clock.now): Band {
    return { top: this.insetTop.value(now), bottom: this.insetBottom.value(now) };
  }

  /** Target insets (where the spring is heading). */
  get insets(): Band {
    return { top: this.insetTop.target, bottom: this.insetBottom.target };
  }

  private bandNdc(b: Band): { c: number; half: number } {
    const H = Math.max(1, window.innerHeight);
    const visible = Math.max(8, H - b.top - b.bottom);
    return { c: (b.bottom - b.top) / H, half: visible / H };
  }

  // --- Shots ---------------------------------------------------------------------------------------

  /** Resolve an intent to a view for the given band. */
  resolve(intent: Intent, b: Band = this.band()): View {
    const { half } = this.bandNdc(b);
    switch (intent.kind) {
      case 'preset':
        return this.presetView(intent.name, half);
      case 'device': {
        const tanBand = Math.tan((FOV * DEG) / 2) * half;
        const dist = intent.extent / (2 * DEVICE_SHARE * tanBand);
        return { target: intent.point.clone(), az: intent.az, el: intent.el, dist, fov: FOV };
      }
      case 'box':
        return this.fit(intent.box, intent.az, intent.el, FOV, half);
      case 'view':
        return cloneView(intent.view);
      case 'free':
        return cloneView(this.view);
    }
  }

  presetView(name: CameraPreset, half = this.bandNdc(this.band()).half): View {
    const { width: W, length: L } = this.layout.building;
    const zone = (id: string) => this.layout.zones.find((z) => z.id === id);
    const boxOf = (r: [number, number, number, number], h: number) => new THREE.Box3().setFromPoints([P(r[0], 0, r[1]), P(r[2], h, r[3])]);
    switch (name) {
      case 'overview':
        return this.fit(this.building, DEFAULT_AZ, DEFAULT_EL, FOV, half);
      case 'top':
        return this.fit(this.building, 0, Math.PI / 2, TOP_FOV, half);
      case 'man_cave': {
        const r = zone('man_cave')?.rect ?? [W * 0.6, 0, W, L * 0.27];
        return this.fit(boxOf(r, 2.2), -18 * DEG, 40 * DEG, FOV, half);
      }
      case 'garage': {
        // From inside, looking back at the door.
        const door = this.layout.openings.find((o) => o.id === 'garage_door');
        const r: [number, number, number, number] = door ? [door.from, 0, door.to, 2.5] : [0, 0, W / 2, 2.5];
        return this.fit(boxOf(r, (door?.height ?? 4) + 0.6), 160 * DEG, 22 * DEG, FOV, half);
      }
      case 'parking': {
        const pts: THREE.Vector3[] = [];
        for (const b of this.layout.parking) {
          const [cx, cz] = b.center;
          const [w, l] = b.size;
          pts.push(P(cx - w / 2 - 0.3, 0, cz - l / 2 - 0.3), P(cx + w / 2 + 0.3, 1.6, cz + l / 2 + 0.3));
        }
        return this.fit(new THREE.Box3().setFromPoints(pts), -144 * DEG, 50 * DEG, FOV, half);
      }
    }
  }

  /**
   * Distance and target so the box's projection fills the band with the margin on its tighter axis and
   * is centered on the other. Exact: in camera axes each corner gives linear constraints
   * |r - a| <= L (z - b) on the camera offset (a, b), so the closest feasible depth b and the centered a
   * have closed forms. The band is symmetric about the shifted principal point, so its half-height
   * `half` (NDC) scales the vertical limit.
   */
  fit(box: THREE.Box3, az: number, el: number, fov: number, half: number): View {
    const q = orientation(az, el);
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(q);
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
    const tanV = Math.tan((fov * DEG) / 2);
    const aspect = window.innerWidth / Math.max(1, window.innerHeight);
    const Lh = LIMIT * tanV * aspect;
    const Lv = LIMIT * tanV * half;
    const corners = boxCorners(box);
    const axis = (u: THREE.Vector3, L: number) => {
      let A = -Infinity;
      let B = Infinity;
      for (const c of corners) {
        const r = c.dot(u);
        const z = c.dot(fwd);
        A = Math.max(A, r - L * z);
        B = Math.min(B, r + L * z);
      }
      return { A, B, bMax: (B - A) / (2 * L) };
    };
    const h = axis(right, Lh);
    const v = axis(up, Lv);
    const b = Math.min(h.bMax, v.bMax) - 1e-4;
    const pos = right.clone().multiplyScalar((h.A + h.B) / 2).addScaledVector(up, (v.A + v.B) / 2).addScaledVector(fwd, b);
    const center = box.getCenter(new THREE.Vector3());
    const depth = center.clone().sub(pos).dot(fwd);
    return { target: pos.clone().addScaledVector(fwd, depth), az, el, dist: depth, fov };
  }

  // --- Moves ---------------------------------------------------------------------------------------

  goPreset(name: CameraPreset, instant = false): void {
    this.restore = undefined;
    this.go({ kind: 'preset', name }, instant, FLY_S);
  }

  /** Distance at which a device of this size fills 40% of the band height. */
  deviceDistance(extent: number, b: Band = this.band()): number {
    const tanBand = Math.tan((FOV * DEG) / 2) * this.bandNdc(b).half;
    return extent / (2 * DEVICE_SHARE * tanBand);
  }

  /** Default viewing angles for a fly-to: the given azimuth (or the current one) and a 3/4 elevation. */
  focusAngles(approach?: THREE.Vector3): { az: number; el: number } {
    const az = approach ? Math.atan2(approach.x, approach.z) : this.view.az;
    const el = THREE.MathUtils.clamp(this.isTop ? DEFAULT_EL : this.view.el, 28 * DEG, 42 * DEG);
    return { az, el };
  }

  /** Fly to a device (motion 7) seen from azimuth `az` and elevation `el`. */
  focus(point: THREE.Vector3, extent: number, az: number, el: number, instant = false): void {
    if (this.intent.kind !== 'device') this.restore = this.intent.kind === 'free' ? { kind: 'view', view: cloneView(this.view) } : this.intent;
    this.go({ kind: 'device', point: point.clone(), extent, az, el: THREE.MathUtils.clamp(el, EL_MIN, EL_MAX) }, instant, FLY_S);
  }

  /** Back to the framing before the fly-to (motion 8). */
  unfocus(instant = false): void {
    if (this.intent.kind !== 'device' && !this.flight) return;
    const back = this.restore ?? { kind: 'preset', name: 'overview' };
    this.restore = undefined;
    this.go(back, instant, RETURN_S);
  }

  /** Double tap on a zone: frame its box from the current side. */
  frameBox(box: THREE.Box3, instant = false): void {
    this.restore = undefined;
    const el = this.isTop ? Math.PI / 2 : this.view.el;
    if (this.isTop) this.go({ kind: 'view', view: { ...this.fit(box, this.view.az, el, TOP_FOV, this.bandNdc(this.band()).half) } }, instant, FLY_S);
    else this.go({ kind: 'box', box, az: this.view.az, el }, instant, FLY_S);
  }

  private go(intent: Intent, instant: boolean, dur: number): void {
    if (instant) {
      this.flight = undefined;
      this.intent = intent;
      Object.assign(this.view, this.resolve(intent));
      return;
    }
    if (this.reduceMotion && this.onCut) {
      this.flight = undefined;
      this.onCut(() => {
        this.intent = intent;
        Object.assign(this.view, this.resolve(intent));
      }, 0.25);
      return;
    }
    this.flight = { from: cloneView(this.view), to: intent, t0: clock.now, dur };
    this.intent = intent;
  }

  /** The user moved the camera: keep the view where it is from now on. */
  grab(): void {
    this.flight = undefined;
    this.restore = undefined;
    this.intent = { kind: 'free' };
  }

  // --- Per frame -----------------------------------------------------------------------------------

  update(now = clock.now): void {
    const b = this.band(now);
    const f = this.flight;
    if (f) {
      const to = this.resolve(f.to, b);
      const raw = (now - f.t0) / f.dur;
      if (raw >= 1) {
        this.flight = undefined;
        Object.assign(this.view, to);
      } else {
        Object.assign(this.view, lerpView(f.from, to, ease(Math.max(0, raw))));
      }
    } else if (this.intent.kind !== 'free' && this.intent.kind !== 'view') {
      Object.assign(this.view, this.resolve(this.intent, b));
    }
    this.clampTarget();
    this.apply(b);
  }

  /** Write the view into the camera. */
  private apply(b: Band): void {
    const v = this.view;
    const cam = this.camera;
    cam.quaternion.copy(orientation(v.az, v.el));
    const back = new THREE.Vector3(0, 0, 1).applyQuaternion(cam.quaternion);
    cam.position.copy(v.target).addScaledVector(back, v.dist);
    cam.fov = v.fov;
    cam.near = Math.max(0.1, v.dist - 45);
    cam.far = v.dist + 90;
    cam.aspect = window.innerWidth / Math.max(1, window.innerHeight);
    cam.shiftY = this.bandNdc(b).c;
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld(true);
  }

  private clampTarget(): void {
    if (!this.layout) return;
    const { width: W, length: L, height: H } = this.layout.building;
    const t = this.view.target;
    t.x = THREE.MathUtils.clamp(t.x, -1, W + 1);
    t.z = THREE.MathUtils.clamp(t.z, -L - 1, 1);
    t.y = THREE.MathUtils.clamp(t.y, 0, H);
  }

  /** Equivalent orbit distance through the 40 degree lens (zoom limits work in this unit). */
  equivalentDistance(v: View = this.view): number {
    return (v.dist * Math.tan((v.fov * DEG) / 2)) / Math.tan((FOV * DEG) / 2);
  }

  zoomLimits(): [number, number] {
    const overview = this.equivalentDistance(this.presetView('overview'));
    return [ZOOM_MIN, Math.max(ZOOM_MAX, overview * 1.1)];
  }

  // --- Fit checks ------------------------------------------------------------------------------------

  /** Building's projected bounds in CSS points: { x: [min, max], y: [min, max] }. */
  projectedBounds(): { x: [number, number]; y: [number, number] } {
    this.camera.updateMatrixWorld(true);
    const W = window.innerWidth;
    const H = window.innerHeight;
    const v = new THREE.Vector3();
    const out = { x: [Infinity, -Infinity] as [number, number], y: [Infinity, -Infinity] as [number, number] };
    for (const c of boxCorners(this.building)) {
      v.copy(c).project(this.camera);
      const x = ((v.x + 1) / 2) * W;
      const y = ((1 - v.y) / 2) * H;
      out.x = [Math.min(out.x[0], x), Math.max(out.x[1], x)];
      out.y = [Math.min(out.y[0], y), Math.max(out.y[1], y)];
    }
    return out;
  }

  /** Building inside the band with the margin, and how much of the limiting dimension it fills. */
  frameFit(): { fits: boolean; fill: number } {
    const b = this.band();
    const W = window.innerWidth;
    const H = window.innerHeight;
    const bandH = H - b.top - b.bottom;
    const p = this.projectedBounds();
    const mx = MARGIN * W - 0.5;
    const my = MARGIN * bandH - 0.5;
    const fits = p.x[0] >= mx && p.x[1] <= W - mx && p.y[0] >= b.top + my && p.y[1] <= H - b.bottom - my;
    const fill = Math.max((p.x[1] - p.x[0]) / W, (p.y[1] - p.y[0]) / bandH);
    return { fits, fill };
  }
}

export function orientation(az: number, el: number): THREE.Quaternion {
  return new THREE.Quaternion().setFromEuler(new THREE.Euler(-el, az, 0, 'YXZ'));
}

function lerpView(a: View, b: View, k: number): View {
  let dAz = b.az - a.az;
  while (dAz > Math.PI) dAz -= 2 * Math.PI;
  while (dAz < -Math.PI) dAz += 2 * Math.PI;
  // Field of view and apparent size ease in log space, so a switch to the 1 degree top lens is a
  // smooth dolly zoom and plain flights ease distance geometrically.
  const ta = Math.tan((a.fov * DEG) / 2);
  const tb = Math.tan((b.fov * DEG) / 2);
  const tan = Math.exp(THREE.MathUtils.lerp(Math.log(ta), Math.log(tb), k));
  const size = Math.exp(THREE.MathUtils.lerp(Math.log(a.dist * ta), Math.log(b.dist * tb), k));
  return {
    target: a.target.clone().lerp(b.target, k),
    az: a.az + dAz * k,
    el: THREE.MathUtils.lerp(a.el, b.el, k),
    dist: size / tan,
    fov: (2 * Math.atan(tan)) / DEG,
  };
}

export function boxCorners(b: THREE.Box3): THREE.Vector3[] {
  const out: THREE.Vector3[] = [];
  for (const x of [b.min.x, b.max.x]) for (const y of [b.min.y, b.max.y]) for (const z of [b.min.z, b.max.z]) out.push(new THREE.Vector3(x, y, z));
  return out;
}

/**
 * Touch and mouse: one-finger pan, pinch zoom, two-finger twist (azimuth) and two-finger vertical drag
 * (elevation, 20 to 70 degrees), double tap. Mouse: drag pans, wheel zooms, right drag rotates.
 * Ignored while a flight is in progress, so gestures never fight a fly-to.
 */
class Gestures {
  private pts = new Map<number, { x: number; y: number }>();
  private ignore = false;
  private rotateDrag = false;
  private lastTap = { t: -1e9, x: 0, y: 0 };
  private down = { x: 0, y: 0, t: 0 };
  private moved = false;
  private ray = new THREE.Raycaster();

  constructor(private rig: CameraRig) {}

  attach(dom: HTMLElement): void {
    dom.addEventListener('pointerdown', (e) => this.onDown(e));
    dom.addEventListener('pointermove', (e) => this.onMove(e));
    dom.addEventListener('pointerup', (e) => this.onUp(e));
    dom.addEventListener('pointercancel', (e) => this.onUp(e));
    dom.addEventListener('contextmenu', (e) => e.preventDefault());
    dom.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        if (this.rig.flying) return;
        this.zoom(Math.exp(e.deltaY * 0.0015));
      },
      { passive: false },
    );
  }

  private onDown(e: PointerEvent): void {
    (e.target as Element).setPointerCapture?.(e.pointerId);
    if (this.pts.size === 0) {
      this.ignore = this.rig.flying;
      this.moved = false;
      this.down = { x: e.clientX, y: e.clientY, t: performance.now() };
      this.rotateDrag = e.pointerType === 'mouse' && (e.button === 2 || e.shiftKey);
    }
    this.pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
  }

  private onMove(e: PointerEvent): void {
    const prev = this.pts.get(e.pointerId);
    if (!prev) return;
    const cur = { x: e.clientX, y: e.clientY };
    if (Math.hypot(cur.x - this.down.x, cur.y - this.down.y) > 6) this.moved = true;
    if (this.ignore || this.rig.flying || !this.moved) {
      this.pts.set(e.pointerId, cur);
      return;
    }
    const v = this.rig.view;
    if (this.pts.size === 1) {
      this.rig.grab();
      if (this.rotateDrag) {
        v.az -= (cur.x - prev.x) * 0.006;
        if (!this.rig.isTop) v.el = THREE.MathUtils.clamp(v.el + (cur.y - prev.y) * 0.004, EL_MIN, EL_MAX);
      } else {
        this.pan(prev, cur);
      }
      this.pts.set(e.pointerId, cur);
      return;
    }
    // Two fingers: compare the pair before and after this pointer moved.
    const ids = [...this.pts.keys()].slice(0, 2);
    if (!ids.includes(e.pointerId)) return;
    const before = ids.map((id) => this.pts.get(id)!);
    this.pts.set(e.pointerId, cur);
    const after = ids.map((id) => this.pts.get(id)!);
    this.rig.grab();
    const d0 = Math.hypot(before[1].x - before[0].x, before[1].y - before[0].y);
    const d1 = Math.hypot(after[1].x - after[0].x, after[1].y - after[0].y);
    if (d0 > 1 && d1 > 1) this.zoom(d0 / d1);
    const a0 = Math.atan2(before[1].y - before[0].y, before[1].x - before[0].x);
    const a1 = Math.atan2(after[1].y - after[0].y, after[1].x - after[0].x);
    let da = a1 - a0;
    if (da > Math.PI) da -= 2 * Math.PI;
    if (da < -Math.PI) da += 2 * Math.PI;
    v.az += da;
    const m0 = { x: (before[0].x + before[1].x) / 2, y: (before[0].y + before[1].y) / 2 };
    const m1 = { x: (after[0].x + after[1].x) / 2, y: (after[0].y + after[1].y) / 2 };
    if (!this.rig.isTop) v.el = THREE.MathUtils.clamp(v.el + (m1.y - m0.y) * 0.004, EL_MIN, EL_MAX);
    else this.pan(m0, m1);
  }

  private onUp(e: PointerEvent): void {
    if (!this.pts.has(e.pointerId)) return;
    this.pts.delete(e.pointerId);
    if (this.pts.size > 0) return;
    const now = performance.now();
    const tap = !this.moved && now - this.down.t < 350;
    if (!tap) return;
    const near = Math.hypot(e.clientX - this.lastTap.x, e.clientY - this.lastTap.y) < 30;
    if (now - this.lastTap.t < 320 && near) {
      this.lastTap.t = -1e9;
      if (!this.rig.flying) this.rig.onDoubleTap?.(e.clientX, e.clientY);
    } else {
      this.lastTap = { t: now, x: e.clientX, y: e.clientY };
    }
  }

  private zoom(factor: number): void {
    const rig = this.rig;
    rig.grab();
    const [lo, hi] = rig.zoomLimits();
    const eq = THREE.MathUtils.clamp(rig.equivalentDistance() * factor, lo, hi);
    rig.view.dist *= eq / rig.equivalentDistance();
  }

  /** Move the target so the floor point under the finger follows it. */
  private pan(a: { x: number; y: number }, b: { x: number; y: number }): void {
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -this.rig.view.target.y);
    const hit = (p: { x: number; y: number }) => {
      this.ray.setFromCamera(new THREE.Vector2((p.x / window.innerWidth) * 2 - 1, -(p.y / window.innerHeight) * 2 + 1), this.rig.camera);
      return this.ray.ray.intersectPlane(plane, new THREE.Vector3());
    };
    const pa = hit(a);
    const pb = hit(b);
    if (!pa || !pb) return;
    const d = pa.sub(pb);
    if (d.length() > 20) return;
    this.rig.view.target.add(d);
    this.rig.update(); // keep the camera in step so the next move hits the same plane point
  }
}
