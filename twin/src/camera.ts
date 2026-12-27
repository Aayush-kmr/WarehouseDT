import * as THREE from 'three';
import type { Layout } from './types';
import type { CameraPreset, DragMode, HapticStyle, Tab } from './bridge';
import { clock, cubicBezier, smooth, Spring } from './clock';
import { P } from './scene/coords';

// Framing rules (docs/design.md 2.2, 2.4, 4, 5.1 and 9).
export const MARGIN = 0.04; // of the visible band, kept clear on every side
const LIMIT = 1 - 2 * MARGIN; // NDC half-extent the fitted box may reach, relative to the band
export const FOV = 40; // vertical, full web view
export const TOP_FOV = 1; // the 2D view: a 1 degree lens from far away is orthographic to within 0.4%
const DEG = Math.PI / 180;
const DEFAULT_AZ = -35 * DEG; // from the front wall's outward normal toward the left: front-left corner
const DEFAULT_EL = 38 * DEG;
export const EL_MIN = 20 * DEG;
export const EL_MAX = 70 * DEG;
const ZOOM_MIN = 2.5; // meters, as seen through the 40 degree lens
/** Pinch-out limit, relative to the overview distance: past it (and held) the toy diorama lifts. */
export const DIORAMA_ZOOM = 1.15;
const DEVICE_SHARE = 0.4; // a focused device fills about 40% of the band height
const FLY_S = 0.9;
const RETURN_S = 0.7;
const LOGIN_S = 1.7; // 9.7: one continuous shot from the login pose into the Devices framing
const bez = cubicBezier(0.32, 0.72, 0, 1);
/** 9.7: flights ease in (no linear start) and settle on the 0.9 s curve. */
const flightEase = (t: number) => bez(t) * smooth(t / 0.22);
const loginEase = cubicBezier(0.45, 0, 0.18, 1);
const REFRAME = { response: 0.6, damping: 0.9 };
const REFRAME_REDUCED = { response: 0.3, damping: 1 }; // 9.2 Reduce Motion: no overshoot
const PULL_MAX = 0.15; // 9.2: up to 1.15x when the sheet is pulled below peek
const PEEK_BOTTOM = 266; // peek bottom inset on the 402 x 874 frame (design 2.2), until the app sends one
const MOMENTUM_TAU = 0.15; // s; momentum is gone after about 0.6 s (9.3)
const EDGE_TAU = 0.09; // s; soft bounds and rubber bands spring back
const AIM_Y = 1; // m; a pan or pinch aims at this height, so the closest zoom stays above the cars and the couch
const PAN_MARGIN = 1; // m; how far past the walls the target may go
const PAN_FAR = 0.6; // share of the pan range left when zoomed all the way out (the building stays on screen)
const GRAZE = 2.5; // floor points further along a view ray than this many times the center's are capped
const PARALLAX_MAX = 2 * DEG; // 9.3
const PARALLAX_TILT = 0.35; // rad of phone tilt for the full parallax
const PARALLAX_PIN_PT = 6; // anchors never move more than this
const TILT_TAU = 0.1; // s; eased over about 0.3 s
/** Tilt changes smaller than this (rad, about 0.1 pt of parallax) don't wake the twin. */
const TILT_DEADZONE = 0.006;
const MOODS_DRIFT = 8 * DEG; // 9.4: +-8 degrees of azimuth on a 12 s loop
const MOODS_PULL = 1.1; // overview pulled back 10%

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
  | { kind: 'tab'; tab: Tab }
  | { kind: 'login' }
  | { kind: 'device'; point: THREE.Vector3; extent: number; az: number; el: number }
  | { kind: 'box'; box: THREE.Box3; az: number; el: number }
  | { kind: 'view'; view: View }
  | { kind: 'free' };

interface Flight {
  from: View;
  to: Intent;
  t0: number;
  dur: number;
  ease: (t: number) => number;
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

/** Rubber band: move `v` by `d` with a resistance that stiffens the further it is past `lo` or `hi`, on the
 * scale of `c`. Integrated over the step, so one long fling can't jump the band. */
function pushPast(v: number, d: number, lo: number, hi: number, c: number): number {
  if (d < 0) return -pushPast(-v, -d, -hi, -lo, c);
  const room = Math.max(0, hi - v);
  if (d <= room) return v + d;
  const over = Math.max(0, v - hi) / c;
  return hi + c * (Math.cbrt((1 + over) ** 3 + (3 * (d - room)) / c) - 1);
}

/** A point on screen, in CSS points. */
interface Pt {
  x: number;
  y: number;
}

/**
 * Camera framing, presets, tab cameras, flights and touch play. Flights, the sheet reframe spring,
 * momentum and parallax are functions of the animation clock, so frozen-time shots and stepped
 * recordings land exactly where they should.
 */
export class CameraRig {
  readonly view: View = { target: new THREE.Vector3(), az: DEFAULT_AZ, el: DEFAULT_EL, dist: 40, fov: FOV };
  private intent: Intent = { kind: 'tab', tab: 'devices' };
  private flight?: Flight;
  private layout!: Layout;
  private building = new THREE.Box3();
  private insetTop = new Spring(0);
  private insetBottom = new Spring(0);
  private peekBottom = -1;
  private pull = new Spring(1);
  private restore?: Intent;
  tab: Tab = 'devices';
  reduceMotion = false;
  /** Called for a camera change under Reduce Motion: the new framing is applied behind a dissolve. */
  onCut?: (apply: () => void, seconds: number) => void;
  onTap?: (x: number, y: number) => void;
  onDoubleTap?: (x: number, y: number) => void;
  onLongPress?: (x: number, y: number) => void;
  onHaptic?: (style: HapticStyle) => void;
  /** The camera left (true) or returned to (false) the tab's default framing. */
  onMoved?: (moved: boolean) => void;
  /** Pinched out past the limit and held 0.5 s (toy diorama). */
  onDioramaHold?: () => void;
  /** While the diorama is up: pinching to zoom back in drops it. */
  onDioramaPinchIn?: () => void;
  /** Set by the diorama egg: gestures only land it. */
  diorama = false;
  readonly gesture = new Gestures(this);
  /** What a one-finger drag does (bridge `dragMode`): move across the floor, or turn and tilt. */
  dragMode: DragMode = 'pan';
  // Momentum (free camera after a gesture): log zoom /s, azimuth and elevation rad/s, pan m/s.
  readonly vel = { zoom: 0, az: 0, el: 0, x: 0, z: 0 };
  /** Screen point whose floor point stays put while zoom and azimuth coast or spring back (between the
   * fingers, or the cursor). Undefined: they turn around the target, at the center of the visible band. */
  pivot?: Pt;
  /** Parallax turn in the current frame: what is on screen includes it. */
  private lean = { az: 0, el: 0 };
  private moved = false;
  private azRef = 0;
  private quarter = 0;
  private limit: 'lo' | 'hi' | null = null;
  // Parallax (9.3): phone tilt targets and the eased offset, in radians.
  private tiltTarget = { pitch: 0, roll: 0 };
  private tiltNow = { pitch: 0, roll: 0 };
  parallax = false;
  /** Pin anchor points (world) currently on screen: they bound the parallax to 6 pt. */
  pinPoints: THREE.Vector3[] = [];
  /** Model pose (toy diorama): the camera and ground take its inverse, so the model appears moved. */
  private pose?: THREE.Matrix4;
  private poseInv = new THREE.Matrix4();
  private lastUpdate = 0;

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

  get isMoved(): boolean {
    return this.moved;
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

  /**
   * Sheet drag (9.2). Interactive insets apply at once; below peek the model zooms in up to 1.15x
   * around its center (rubber band). The final message settles everything with the sheet spring.
   */
  viewport(top: number, bottom: number, interactive: boolean): void {
    const s = this.reduceMotion ? REFRAME_REDUCED : REFRAME;
    if (interactive) {
      this.setInsets(top, bottom, true);
      const peek = this.peekBottom > 0 ? this.peekBottom : (PEEK_BOTTOM * window.innerHeight) / 874;
      const below = Math.max(0, peek - bottom);
      this.pull.snap(1 + PULL_MAX * Math.tanh(below / 70));
    } else {
      this.setInsets(top, bottom);
      if (bottom > 0) this.peekBottom = this.peekBottom > 0 ? Math.min(this.peekBottom, bottom) : bottom;
      this.pull.set(1, s.response, s.damping);
    }
  }

  /** Current pull-below-peek zoom factor (1 at rest). */
  pullZoom(now = clock.now): number {
    return this.pull.value(now);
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
  resolve(intent: Intent, b: Band = this.band(), now = clock.now): View {
    const { half } = this.bandNdc(b);
    switch (intent.kind) {
      case 'preset':
        return this.presetView(intent.name, half);
      case 'tab':
        return this.tabView(intent.tab, half, now);
      case 'login': {
        // 9.7: high and wide behind the login card; the first `camera` message dollies down from here.
        const v = this.presetView('overview', half);
        return { ...v, az: v.az - 28 * DEG, el: 63 * DEG, dist: v.dist * 1.9 };
      }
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

  /** Each tab's default camera (design 9.4). */
  tabView(tab: Tab, half = this.bandNdc(this.band()).half, now = clock.now): View {
    const { width: W, length: L } = this.layout.building;
    const zone = (id: string) => this.layout.zones.find((z) => z.id === id);
    switch (tab) {
      case 'devices':
        return this.presetView('overview', half);
      case 'glow': {
        // Couch, TV stand strip and string lights (up to 2.75 m) fill the band.
        const r = zone('man_cave')?.rect ?? [W * 0.6, 0, W, L * 0.27];
        return this.fit(new THREE.Box3().setFromPoints([P(r[0], 0, r[1]), P(r[2], 2.9, r[3])]), -18 * DEG, 40 * DEG, FOV, half);
      }
      case 'moods': {
        const v = this.presetView('overview', half);
        v.dist *= MOODS_PULL;
        // A decor loop: on the ambient clock, so it holds still while the twin sleeps (render on demand).
        if (!this.reduceMotion) v.az += MOODS_DRIFT * Math.sin(((now - clock.idle) / 12) * Math.PI * 2);
        return v;
      }
      case 'climate': {
        // Thermostat (right wall) and air monitor (back wall), seen square to the line between them from
        // the room side, with the floor in front of that corner for the haze.
        return this.fit(new THREE.Box3().setFromPoints(this.climatePoints()), -56 * DEG, 46 * DEG, FOV, half);
      }
    }
  }

  /** Corners of the Climate framing: the back-right corner of the building, floor to 2.2 m. */
  private climatePoints(): THREE.Vector3[] {
    const { width: W, length: L } = this.layout.building;
    return [P(W * 0.46, 0, L * 0.46), P(W, 2.2, L)];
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

  /** The tab's default camera (9.4). Switching tabs always lands on the default, even after play. */
  goTab(tab: Tab, instant = false, opts: { login?: boolean } = {}): void {
    this.tab = tab;
    this.restore = undefined;
    if (opts.login) this.go({ kind: 'tab', tab }, instant, LOGIN_S, loginEase);
    else this.go({ kind: 'tab', tab }, instant, FLY_S);
  }

  /** Back to the current tab's default (Recenter, double tap on empty floor). */
  recenter(instant = false): void {
    this.goTab(this.tab, instant, { login: this.intent.kind === 'login' });
  }

  /** 9.7: start high and wide behind the login card (first `init`). */
  goLogin(): void {
    this.restore = undefined;
    this.go({ kind: 'login' }, true, 0);
  }

  get atLogin(): boolean {
    return this.intent.kind === 'login';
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
    const back = this.restore ?? { kind: 'tab', tab: this.tab };
    this.restore = undefined;
    this.go(back, instant, RETURN_S);
  }

  /** Frame a box from a given side (debug: rear three-quarter views of the cars). */
  frameBoxFrom(box: THREE.Box3, az: number, el: number, instant = false): void {
    this.restore = undefined;
    this.go({ kind: 'box', box, az, el }, instant, FLY_S);
  }

  /** Double tap on a zone: frame its box from the current side. */
  frameBox(box: THREE.Box3, instant = false): void {
    this.restore = undefined;
    const el = this.isTop ? Math.PI / 2 : THREE.MathUtils.clamp(this.view.el, EL_MIN, EL_MAX);
    if (this.isTop) this.go({ kind: 'view', view: { ...this.fit(box, this.view.az, el, TOP_FOV, this.bandNdc(this.band()).half) } }, instant, FLY_S);
    else this.go({ kind: 'box', box, az: this.view.az, el }, instant, FLY_S);
  }

  private go(intent: Intent, instant: boolean, dur: number, ease = flightEase): void {
    this.stopMomentum();
    clock.wake();
    if (instant) {
      this.flight = undefined;
      this.intent = intent;
      Object.assign(this.view, this.resolve(intent));
      this.checkMoved();
      return;
    }
    if (this.reduceMotion && this.onCut) {
      this.flight = undefined;
      this.onCut(() => {
        this.intent = intent;
        Object.assign(this.view, this.resolve(intent));
        this.checkMoved();
      }, 0.25);
      return;
    }
    this.flight = { from: cloneView(this.view), to: intent, t0: clock.now, dur, ease };
    clock.wake(clock.now + dur);
    this.intent = intent;
    this.checkMoved();
  }

  /**
   * The user moved the camera: keep the view where it is from now on. The target always sits on the line
   * of sight through the center of the visible band; grabbing only slides it along that line, so the
   * picture doesn't change. `orbit` from a tab or preset framing aims at the building's center, so the
   * building turns in place. Everything else (pan, pinch, twist, tilt) aims at the floor, so a later
   * orbit turns around what the user moved to. A framed zone or device keeps its own target.
   */
  grab(orbit = false): void {
    if (this.intent.kind !== 'free') {
      this.azRef = this.view.az;
      this.quarter = 0;
      this.limit = null;
      const k = this.intent.kind;
      if (orbit && (k === 'tab' || k === 'preset' || k === 'login')) this.lockOnBuilding();
    }
    if (!orbit) this.aimAtFloor();
    this.flight = undefined;
    this.restore = undefined;
    this.intent = { kind: 'free' };
    this.checkMoved();
  }

  /** Slide the target along the line of sight to AIM_Y, or to where the line leaves the building. */
  private aimAtFloor(): void {
    const v = this.view;
    if (Math.abs(v.target.y - AIM_Y) < 1e-6) return;
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(orientation(v.az, v.el));
    if (fwd.y > -0.05) return;
    let t = (AIM_Y - v.target.y) / fwd.y;
    const b = this.targetBounds();
    if (t > 0) {
      for (const k of ['x', 'z'] as const) {
        if (Math.abs(fwd[k]) > 1e-6) t = Math.min(t, ((fwd[k] > 0 ? b.max[k] : b.min[k]) - v.target[k]) / fwd[k]);
      }
      if (t <= 0) return;
    } else if (v.dist + t < ZOOM_MIN || !b.containsPoint(v.target.clone().addScaledVector(fwd, t))) return; // a low device up close keeps its aim
    v.target.addScaledVector(fwd, t);
    v.dist += t;
  }

  /**
   * The floor point (y = 0) under a screen point, through the projection on screen (lens shift, sheet
   * pull and parallax included). Rays near or above the horizon are capped at GRAZE times the center's
   * reach, so a finger up there moves the floor by a bounded step.
   */
  floorAt(p: Pt): THREE.Vector3 {
    const v = this.view;
    const el = v.el + this.lean.el;
    const q = orientation(v.az + this.lean.az, el);
    const o = new THREE.Vector3(0, 0, v.dist / this.pull.value()).applyQuaternion(q).add(v.target);
    const ray = new THREE.Vector3((p.x / window.innerWidth) * 2 - 1, 1 - (p.y / window.innerHeight) * 2, 0.5);
    ray.applyMatrix4(this.camera.projectionMatrixInverse).normalize().applyQuaternion(q);
    const reach = (GRAZE * o.y) / Math.max(0.1, Math.sin(el));
    const t = ray.y < 0 ? Math.min(o.y / -ray.y, reach) : reach;
    return o.addScaledVector(ray, t).setY(0);
  }

  /** Move the target across the floor, with soft resistance past the pan bounds. */
  pan(dx: number, dz: number): void {
    const t = this.view.target;
    const b = this.panBounds();
    const c = THREE.MathUtils.clamp(this.equivalentDistance() * 0.05, 0.3, 1.5);
    t.x = pushPast(t.x, dx, b.min.x, b.max.x, c);
    t.z = pushPast(t.z, dz, b.min.z, b.max.z, c);
  }

  /** Apply `change` (zoom, turn) to the view while the floor point under `at` stays under it. */
  around(at: Pt | undefined, change: (v: View) => void): void {
    const from = at && this.floorAt(at);
    change(this.view);
    if (!from) return;
    from.sub(this.floorAt(at));
    this.pan(from.x, from.z);
  }

  /** Re-express the view with its target on the line of sight, nearest the building's center. */
  private lockOnBuilding(): void {
    const v = this.view;
    const q = orientation(v.az, v.el);
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(q);
    const pos = v.target.clone().addScaledVector(fwd, -v.dist);
    const c = this.building.getCenter(new THREE.Vector3());
    c.y = Math.min(c.y, 1.5); // aim at room height, not the roof
    const d = Math.max(1, c.clone().sub(pos).dot(fwd));
    v.target.copy(pos).addScaledVector(fwd, d);
    v.dist = d;
  }

  stopMomentum(): void {
    this.vel.zoom = this.vel.az = this.vel.el = this.vel.x = this.vel.z = 0;
  }

  /** Is this intent the current tab's default framing? A fly-to counts as where it will return. */
  private isDefault(i: Intent): boolean {
    if (i.kind === 'device') return this.restore ? this.isDefault(this.restore) : true;
    if (i.kind === 'login') return true;
    if (i.kind === 'tab') return i.tab === this.tab;
    if (i.kind === 'preset') return i.name === 'overview' && this.tab === 'devices';
    return false;
  }

  private checkMoved(): void {
    const moved = !this.isDefault(this.intent);
    if (moved !== this.moved) {
      this.moved = moved;
      this.onMoved?.(moved);
    }
  }

  // --- Parallax and pose -----------------------------------------------------------------------------

  /** Phone tilt (radians, relative to when tilt started). Samples within TILT_DEADZONE of the eased tilt
   * are dropped, so a phone held still (30 samples a second of sensor noise) lets the twin sleep. */
  setTilt(pitch: number, roll: number): void {
    const p = Number.isFinite(pitch) ? pitch : 0;
    const r = Number.isFinite(roll) ? roll : 0;
    const wantsMotion = this.parallax || this.diorama;
    if (wantsMotion && Math.max(Math.abs(p - this.tiltNow.pitch), Math.abs(r - this.tiltNow.roll)) < TILT_DEADZONE && (p !== 0 || r !== 0)) return;
    this.tiltTarget.pitch = p;
    this.tiltTarget.roll = r;
    if (wantsMotion) clock.wake();
  }

  /**
   * Render on demand: true while the camera is still moving on its own (a flight, momentum, a rubber
   * band, a spring, parallax easing) or a finger is down.
   */
  busy(now = clock.now): boolean {
    if (this.flight || this.gesture.active) return true;
    if (this.vel.az || this.vel.el || this.vel.zoom || this.vel.x || this.vel.z) return true;
    if (this.insetTop.moving(now) || this.insetBottom.moving(now) || this.pull.moving(now)) return true;
    const tilting = Math.abs(this.tiltTarget.pitch - this.tiltNow.pitch) > 1e-4 || Math.abs(this.tiltTarget.roll - this.tiltNow.roll) > 1e-4;
    if (tilting && (this.parallax || this.diorama)) return true;
    if (this.intent.kind === 'free') {
      const v = this.view;
      if (!this.isTop && (v.el < EL_MIN - 1e-5 || v.el > EL_MAX + 1e-5)) return true;
      const [lo, hi] = this.zoomLimits();
      const eq = this.equivalentDistance();
      if (eq < lo * (1 - 1e-5) || eq > hi * (1 + 1e-5)) return true;
      const b = this.panBounds();
      if (v.target.x < b.min.x || v.target.x > b.max.x || v.target.z < b.min.z || v.target.z > b.max.z) return true;
    }
    // The Moods tab camera drifts on the ambient clock; only flights and gestures wake it.
    return false;
  }

  /** Jump the eased tilt to its target (staged shots). */
  snapTilt(): void {
    this.tiltNow.pitch = this.tiltTarget.pitch;
    this.tiltNow.roll = this.tiltTarget.roll;
  }

  /** Eased phone tilt, normalized to -1..1 at 0.35 rad (shared by parallax and the diorama). */
  tiltAmount(): { pitch: number; roll: number } {
    const n = (v: number) => THREE.MathUtils.clamp(v / PARALLAX_TILT, -1, 1);
    return { pitch: n(this.tiltNow.pitch), roll: n(this.tiltNow.roll) };
  }

  /** Model pose (toy diorama), or undefined for none. */
  setPose(m: THREE.Matrix4 | undefined): void {
    this.pose = m;
    if (m) this.poseInv.copy(m).invert();
  }

  /** Inverse model pose: the ground and contact shadow take it so they stay put while the model moves. */
  get groundMatrix(): THREE.Matrix4 {
    return this.pose ? this.poseInv : IDENTITY;
  }

  /** Largest parallax angle that keeps every on-screen pin within 6 pt. */
  private parallaxLimit(): number {
    const cam = this.camera;
    const f = window.innerHeight / 2 / Math.tan((cam.fov * DEG) / 2);
    let worst = 0;
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion);
    for (const p of this.pinPoints) {
      const r = p.distanceTo(this.view.target);
      const depth = Math.max(0.5, p.clone().sub(cam.position).dot(fwd));
      worst = Math.max(worst, (r * f) / depth);
    }
    return worst > 0 ? Math.min(PARALLAX_MAX, (0.8 * PARALLAX_PIN_PT) / worst) : PARALLAX_MAX;
  }

  // --- Per frame -----------------------------------------------------------------------------------

  update(now = clock.now): void {
    const dt = Math.max(0, Math.min(0.1, now - this.lastUpdate));
    this.lastUpdate = now;
    const b = this.band(now);
    const f = this.flight;
    if (f) {
      const to = this.resolve(f.to, b, now);
      const raw = (now - f.t0) / Math.max(1e-6, f.dur);
      if (raw >= 1) {
        this.flight = undefined;
        Object.assign(this.view, to);
      } else {
        Object.assign(this.view, lerpView(f.from, to, f.ease(Math.max(0, raw))));
      }
    } else if (this.intent.kind !== 'free' && this.intent.kind !== 'view') {
      Object.assign(this.view, this.resolve(this.intent, b, now));
    }
    if (this.intent.kind === 'free') this.play(dt);
    else this.clampTarget();
    this.gesture.update(now);
    // Parallax eases toward the phone tilt (0.3 s).
    const k = 1 - Math.exp(-dt / TILT_TAU);
    this.tiltNow.pitch += (this.tiltTarget.pitch - this.tiltNow.pitch) * k;
    this.tiltNow.roll += (this.tiltTarget.roll - this.tiltNow.roll) * k;
    this.apply(b, now);
  }

  /** Free camera after a gesture: momentum, rubber bands springing back, haptics. */
  private play(dt: number): void {
    const v = this.view;
    const g = this.gesture;
    const touching = g.active;
    if (!touching && dt > 0) {
      const m = this.vel;
      v.el += m.el * dt;
      if (m.az || m.zoom) {
        this.around(this.pivot, () => {
          v.az += m.az * dt;
          v.dist *= Math.exp(m.zoom * dt);
        });
      }
      if (m.x || m.z) this.pan(m.x * dt, m.z * dt);
      const decay = Math.exp(-dt / MOMENTUM_TAU);
      for (const k of ['az', 'el', 'zoom', 'x', 'z'] as const) m[k] *= decay;
      if (Math.max(Math.abs(m.az), Math.abs(m.el), Math.abs(m.zoom)) < 1e-4 && Math.hypot(m.x, m.z) < 1e-3) this.stopMomentum();
      // Rubber bands: elevation and zoom past a limit spring back, and momentum into the limit dies.
      const back = 1 - Math.exp(-dt / EDGE_TAU);
      if (!this.isTop) {
        const el = THREE.MathUtils.clamp(v.el, EL_MIN, EL_MAX);
        if (el !== v.el) {
          v.el += (el - v.el) * back;
          this.vel.el = 0;
        }
      }
      const [lo, hi] = this.zoomLimits();
      const eq = this.equivalentDistance();
      const ceq = THREE.MathUtils.clamp(eq, lo, hi);
      if (Math.abs(ceq - eq) > 1e-6) {
        this.around(this.pivot, () => (v.dist *= Math.exp(Math.log(ceq / eq) * back)));
        this.vel.zoom = 0;
      }
      const b = this.panBounds();
      for (const k of ['x', 'z'] as const) {
        const to = THREE.MathUtils.clamp(v.target[k], b.min[k], b.max[k]);
        const off = to - v.target[k];
        if (!off) continue;
        v.target[k] = Math.abs(off) < 1e-3 ? to : v.target[k] + off * back;
        this.vel[k] = 0;
      }
    }
    // Rigid haptic once at each zoom limit; light haptic every 90 degrees of rotation.
    const [lo, hi] = this.zoomLimits();
    const eq = this.equivalentDistance();
    const lim = eq >= hi * 0.999 ? 'hi' : eq <= lo * 1.001 ? 'lo' : null;
    if (lim && lim !== this.limit) this.onHaptic?.('rigid');
    this.limit = lim;
    const q = Math.trunc((v.az - this.azRef) / (Math.PI / 2));
    if (q !== this.quarter) this.onHaptic?.('light');
    this.quarter = q;
  }

  /**
   * Where a pan may take the target. Up close: the building plus a meter. From half the overview distance
   * out the range shrinks around the building's center, so its middle is always on screen at the end.
   */
  panBounds(): THREE.Box3 {
    const b = this.targetBounds();
    if (!this.layout) return b;
    const far = this.equivalentDistance() / this.equivalentDistance(this.presetView('overview'));
    const k = 1 - (1 - PAN_FAR) * smooth((far - 0.5) / 0.5);
    const c = b.getCenter(new THREE.Vector3());
    b.min.sub(c).multiplyScalar(k).add(c);
    b.max.sub(c).multiplyScalar(k).add(c);
    return b;
  }

  /** The building plus a meter: where any camera target belongs. */
  targetBounds(): THREE.Box3 {
    if (!this.layout) return new THREE.Box3(new THREE.Vector3(-1e3, 0, -1e3), new THREE.Vector3(1e3, 50, 1e3));
    const { width: W, length: L, height: H } = this.layout.building;
    return new THREE.Box3(new THREE.Vector3(-PAN_MARGIN, 0, -L - PAN_MARGIN), new THREE.Vector3(W + PAN_MARGIN, H, PAN_MARGIN));
  }

  /** Write the view into the camera, plus the transient sheet pull, parallax and model pose. */
  private apply(b: Band, now: number): void {
    const v = this.view;
    const cam = this.camera;
    let az = v.az;
    let el = v.el;
    if (this.parallax && !this.isTop) {
      // Measure with the plain view first, then turn by at most the angle that keeps pins within 6 pt.
      cam.quaternion.copy(orientation(az, el));
      cam.position.copy(v.target).addScaledVector(new THREE.Vector3(0, 0, 1).applyQuaternion(cam.quaternion), v.dist);
      const lim = this.parallaxLimit();
      const t = this.tiltAmount();
      const len = Math.hypot(t.pitch, t.roll);
      const s = len > 1 ? 1 / len : 1;
      az -= t.roll * s * lim;
      el += t.pitch * s * lim;
    }
    this.lean = { az: az - v.az, el: el - v.el };
    const dist = v.dist / this.pull.value(now);
    cam.quaternion.copy(orientation(az, el));
    const back = new THREE.Vector3(0, 0, 1).applyQuaternion(cam.quaternion);
    cam.position.copy(v.target).addScaledVector(back, dist);
    cam.fov = v.fov;
    cam.near = Math.max(0.1, dist - 45);
    cam.far = dist + 90;
    cam.aspect = window.innerWidth / Math.max(1, window.innerHeight);
    cam.shiftY = this.bandNdc(b).c;
    cam.updateProjectionMatrix();
    if (this.pose) {
      cam.updateMatrix();
      const m = new THREE.Matrix4().multiplyMatrices(this.poseInv, cam.matrix);
      m.decompose(cam.position, cam.quaternion, cam.scale);
      cam.near = Math.max(0.1, cam.near - 4);
      cam.far += 8;
      cam.updateProjectionMatrix();
    }
    cam.updateMatrixWorld(true);
  }

  private clampTarget(): void {
    if (!this.layout) return;
    this.view.target.clamp(this.targetBounds().min, this.targetBounds().max);
  }

  /** Equivalent orbit distance through the 40 degree lens (zoom limits work in this unit). */
  equivalentDistance(v: View = this.view): number {
    return (v.dist * Math.tan((v.fov * DEG) / 2)) / Math.tan((FOV * DEG) / 2);
  }

  /** 2.5 m in; out to just past the overview (the toy diorama threshold, 9.3 and 9.6). */
  zoomLimits(): [number, number] {
    const overview = this.equivalentDistance(this.presetView('overview'));
    return [ZOOM_MIN, Math.max(40, overview * DIORAMA_ZOOM)];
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

const IDENTITY = new THREE.Matrix4();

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

interface Sample {
  t: number;
  leq: number;
  az: number;
  el: number;
  /** Floor distance the fingers panned so far (without what zoom and twist need to stay on their pivot). */
  x: number;
  z: number;
}

const TAP_S = 0.45;
const DOUBLE_TAP_S = 0.32;
const LONG_PRESS_S = 0.6; // 9.6 comfy couch
const DIORAMA_HOLD_S = 0.5; // 9.6 toy diorama
const ZOOM_RUBBER = 0.1; // log units past a zoom limit (about 10%)
const EL_RUBBER = 6 * DEG;
const SLOP_PT = 6; // a finger that moves less is a tap or a long press
const FLING_S = 0.12; // the last finger lifts this soon after the last move: momentum
const TILT_PT = 6; // two fingers this far up or down together: tilt
const PAIR_PT = 4; // pinch, twist or sideways travel that rules tilt out
const LONE_S = 0.05; // the second finger holds still this long: not a tilt

/**
 * Touch and mouse play (design 9.3), the gestures of a map. One finger pans across the floor (the floor
 * point under it sticks to it) or, with `dragMode` orbit, turns and tilts (elevation 20 to 70 degrees).
 * Two fingers work the same in both modes: pinch zooms toward the point between them, twist turns around
 * it, moving sideways pans, and moving up or down together tilts. All with momentum and rubber bands.
 * Taps, double taps and long presses go to the rig's callbacks. Mouse: left drag follows `dragMode`,
 * right drag or shift+drag does the other one, the wheel zooms toward the cursor. Time is the animation
 * clock, so scripted touches (`input`) replay identically. Ignored while a flight is in progress, so
 * gestures never fight a fly-to.
 */
export class Gestures {
  private pts = new Map<number, Pt>();
  private ignore = false;
  private lastTap = { t: -1e9, x: 0, y: 0 };
  private down = { x: 0, y: 0, t: 0 };
  private moved = false;
  private longFired = false;
  private samples: Sample[] = [];
  private panned = { x: 0, z: 0 };
  /** One finger, not dragging yet: a pan starts from where it landed, so the floor sticks to that point. */
  private fresh = false;
  /** What one finger does in this gesture, fixed when it lands. */
  private drag: DragMode = 'pan';
  private rightButton = false;
  /** What the two fingers are doing; decided once per pair (`decide`). */
  private pair: 'undecided' | 'tilt' | 'map' = 'undecided';
  private pairFrom: Pt[] = [];
  private pairAt: Pt[] = [];
  private pairT = -1;
  /** Where the finger left over from a pair rests: it only drags again after a real move. */
  private rest?: Pt;
  private pinchStart = 0;
  private pinchedIn = false;
  private pastHiSince = -1;
  private dioramaFired = false;

  constructor(private rig: CameraRig) {}

  get active(): boolean {
    return this.pts.size > 0;
  }

  attach(dom: HTMLElement): void {
    const capture = (e: PointerEvent) => {
      try {
        (e.target as Element).setPointerCapture?.(e.pointerId);
      } catch {
        /* synthetic pointers */
      }
    };
    dom.addEventListener('pointerdown', (e) => {
      capture(e);
      const mouse = e.pointerType === 'mouse';
      this.rightButton = mouse && e.button === 2;
      this.input('down', e.pointerId, e.clientX, e.clientY, { other: mouse && (e.button === 2 || e.shiftKey) });
    });
    dom.addEventListener('pointermove', (e) => this.input('move', e.pointerId, e.clientX, e.clientY));
    dom.addEventListener('pointerup', (e) => this.input('up', e.pointerId, e.clientX, e.clientY, { cancel: this.rightButton }));
    dom.addEventListener('pointercancel', (e) => this.input('up', e.pointerId, e.clientX, e.clientY, { cancel: true }));
    dom.addEventListener('contextmenu', (e) => e.preventDefault());
    dom.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        clock.wake();
        if (this.rig.diorama) {
          if (e.deltaY < 0) this.rig.onDioramaPinchIn?.();
          return;
        }
        if (this.rig.flying) return;
        this.wheel(Math.exp(e.deltaY * 0.0015), { x: e.clientX, y: e.clientY });
      },
      { passive: false },
    );
  }

  /** One pointer event, from the DOM or a script (debug.touch). `other`: drag in the mode that is not
   * selected; `cancel`: an up that is not a tap. */
  input(phase: 'down' | 'move' | 'up', id: number, x: number, y: number, opts: { cancel?: boolean; other?: boolean } = {}): void {
    clock.wake();
    if (phase === 'down') this.onDown(id, x, y, !!opts.other);
    else if (phase === 'move') this.onMove(id, x, y);
    else this.onUp(id, x, y, !!opts.cancel);
  }

  private onDown(id: number, x: number, y: number, other: boolean): void {
    const now = clock.now;
    if (this.pts.size === 0) {
      this.ignore = this.rig.flying;
      this.moved = false;
      this.longFired = false;
      this.dioramaFired = false;
      this.pastHiSince = -1;
      this.down = { x, y, t: now };
      this.samples = [];
      this.rest = undefined;
      this.fresh = true;
      const mode = this.rig.dragMode;
      this.drag = other ? (mode === 'pan' ? 'orbit' : 'pan') : mode;
      if (!this.ignore) this.rig.stopMomentum();
    }
    this.pts.set(id, { x, y });
    if (this.pts.size === 2) {
      const [a, b] = this.fingers();
      this.pinchStart = Math.hypot(b.x - a.x, b.y - a.y);
      this.pinchedIn = false;
    }
    if (this.pts.size >= 2) this.startPair();
  }

  /** The first two fingers down. */
  private fingers(): Pt[] {
    return [...this.pts.values()].slice(0, 2);
  }

  private startPair(): void {
    this.fresh = false;
    this.pair = 'undecided';
    this.pairFrom = this.pairAt = this.fingers();
    this.pairT = -1;
    this.samples = [];
  }

  private onMove(id: number, x: number, y: number): void {
    const prev = this.pts.get(id);
    if (!prev) return;
    const cur = { x, y };
    if (Math.hypot(cur.x - this.down.x, cur.y - this.down.y) > SLOP_PT || this.pts.size > 1) this.moved = true;
    const rig = this.rig;
    this.pts.set(id, cur);
    if (rig.diorama || this.ignore || rig.flying) {
      // Not steering: if this gesture gets the camera back, it starts from where the fingers are then.
      this.fresh = false;
      if (this.pts.size > 1) this.startPair();
    }
    if (rig.diorama) {
      if (this.pts.size >= 2 && !this.pinchedIn) {
        const [a, b] = this.fingers();
        // Pinching back in (fingers apart, zooming in) drops the toy.
        if (Math.hypot(b.x - a.x, b.y - a.y) > this.pinchStart * 1.12) {
          this.pinchedIn = true;
          rig.onDioramaPinchIn?.();
        }
      }
      return;
    }
    if (this.ignore || rig.flying) return;
    if (this.pts.size > 1) return this.movePair();
    if (!this.moved) return;
    if (this.rest) {
      // The finger left over from a pinch: its last wobble is not a drag.
      if (Math.hypot(cur.x - this.rest.x, cur.y - this.rest.y) <= SLOP_PT) return;
      this.rest = undefined;
      this.samples = [];
      return;
    }
    rig.pivot = undefined;
    if (this.drag === 'orbit') {
      // Turn: azimuth across, elevation (20 to 70 degrees, rubber band) up and down.
      rig.grab(true);
      rig.view.az -= (cur.x - prev.x) * 0.006;
      this.tilt((cur.y - prev.y) * 0.004);
    } else {
      rig.grab();
      this.slide(this.fresh ? this.down : prev, cur);
    }
    this.fresh = false;
    this.sample();
  }

  /** Pan so the floor point under `a` ends up under `b`. */
  private slide(a: Pt, b: Pt): void {
    const from = this.rig.floorAt(a).sub(this.rig.floorAt(b));
    this.rig.pan(from.x, from.z);
    this.panned.x += from.x;
    this.panned.z += from.z;
  }

  /** Two fingers moved: from where they were last used (`pairAt`) to where they are. */
  private movePair(): void {
    const rig = this.rig;
    const now = this.fingers();
    if (this.pair === 'undecided') {
      this.decide(now);
      if (this.pair === 'undecided') return;
    }
    const was = this.pairAt;
    this.pairAt = now;
    const mid = (p: Pt[]) => ({ x: (p[0].x + p[1].x) / 2, y: (p[0].y + p[1].y) / 2 });
    const from = mid(was);
    const to = mid(now);
    rig.grab();
    if (this.pair === 'tilt') {
      rig.pivot = undefined;
      this.tilt((to.y - from.y) * 0.004);
      this.sample();
      return;
    }
    const d0 = Math.hypot(was[1].x - was[0].x, was[1].y - was[0].y);
    const d1 = Math.hypot(now[1].x - now[0].x, now[1].y - now[0].y);
    const turn = turned(was, now);
    rig.around(from, (v) => {
      if (d0 > 1 && d1 > 1) v.dist *= this.pinch(d0 / d1);
      v.az += turn;
    });
    this.slide(from, to);
    rig.pivot = to;
    this.sample();
  }

  /**
   * What are the two fingers doing? Tilt: both moved the same way up or down by a similar amount and
   * kept their distance. Anything else (pinch, twist, sideways, one finger holding still) is a map move,
   * and then the pair never tilts. The first few points wait here; a map move catches up on them, so the
   * floor stays under the fingers.
   */
  private decide(now: Pt[]): void {
    const d = now.map((p, i) => ({ x: p.x - this.pairFrom[i].x, y: p.y - this.pairFrom[i].y }));
    const far = d.map((v) => Math.hypot(v.x, v.y));
    if (this.pairT < 0 && Math.max(...far) > 0) this.pairT = clock.now;
    if (Math.min(...far) < 2) {
      // Touches report one finger at a time: give the other one a moment before calling it still.
      if (Math.max(...far) > PAIR_PT && clock.now - this.pairT >= LONE_S) this.pair = 'map';
      return;
    }
    const gap = (p: Pt[]) => Math.hypot(p[1].x - p[0].x, p[1].y - p[0].y);
    const spread = Math.abs(gap(now) - gap(this.pairFrom));
    const twist = (Math.abs(turned(this.pairFrom, now)) * gap(now)) / 2;
    const across = Math.abs(d[0].x + d[1].x) / 2;
    const down = Math.abs(d[0].y + d[1].y) / 2;
    const [lo, hi] = [Math.abs(d[0].y), Math.abs(d[1].y)].sort((a, b) => a - b);
    const together = d[0].y * d[1].y > 0 && lo >= hi * 0.4 && across <= down * 0.6 && spread <= 2 + down * 0.4;
    if (together && !this.rig.isTop) {
      if (down < TILT_PT) return;
      this.pair = 'tilt';
      this.pairAt = now;
    } else if (Math.max(spread, twist, across, this.rig.isTop ? down : 0) > PAIR_PT) this.pair = 'map';
  }

  private onUp(id: number, x: number, y: number, cancel: boolean): void {
    if (!this.pts.has(id)) return;
    this.pts.delete(id);
    if (this.pts.size > 1) return this.startPair();
    if (this.pts.size === 1) {
      // Fingers never lift in the same instant: the pair's samples still make its momentum.
      this.rest = [...this.pts.values()][0];
      return;
    }
    const now = clock.now;
    if (this.moved && !this.rig.diorama && !this.ignore) this.release(now);
    const tap = !cancel && !this.moved && !this.longFired && now - this.down.t < TAP_S;
    if (!tap) return;
    this.rig.onTap?.(x, y);
    const near = Math.hypot(x - this.lastTap.x, y - this.lastTap.y) < 30;
    if (now - this.lastTap.t < DOUBLE_TAP_S && near) {
      this.lastTap.t = -1e9;
      if (!this.rig.flying) this.rig.onDoubleTap?.(x, y);
    } else {
      this.lastTap = { t: now, x, y };
    }
  }

  /** Long press and the diorama hold run on the clock between pointer events. */
  update(now: number): void {
    if (this.pts.size === 1 && !this.moved && !this.longFired && !this.rightButton && now - this.down.t >= LONG_PRESS_S) {
      this.longFired = true;
      this.rig.onLongPress?.(this.down.x, this.down.y);
    }
    if (this.pts.size >= 2 && !this.rig.diorama && !this.dioramaFired) {
      const [, hi] = this.rig.zoomLimits();
      const past = this.rig.equivalentDistance() > hi * 1.01;
      if (!past) this.pastHiSince = -1;
      else if (this.pastHiSince < 0) this.pastHiSince = now;
      else if (now - this.pastHiSince >= DIORAMA_HOLD_S) {
        this.dioramaFired = true;
        this.rig.onDioramaHold?.();
      }
    }
  }

  private sample(): void {
    const v = this.rig.view;
    // One per frame: two fingers report one after the other, and halfway through the point between them is off.
    if (this.samples[this.samples.length - 1]?.t === clock.now) this.samples.pop();
    this.samples.push({ t: clock.now, leq: Math.log(this.rig.equivalentDistance()), az: v.az, el: v.el, ...this.panned });
    if (this.samples.length > 24) this.samples.shift();
  }

  /** Fling: velocity over the last ~0.1 s of samples carries on as momentum. */
  private release(now: number): void {
    const s = this.samples;
    const last = s[s.length - 1];
    if (!last || now - last.t > FLING_S) return; // held still before letting go
    let first = last;
    for (let i = s.length - 1; i >= 0 && last.t - s[i].t <= 0.1; i--) first = s[i];
    const dt = last.t - first.t;
    if (dt < 1 / 120) return;
    const vel = this.rig.vel;
    const cap = (x: number, m: number) => THREE.MathUtils.clamp(x, -m, m);
    vel.zoom = cap((last.leq - first.leq) / dt, 2.5); // at most about 1.5x more after a quick pinch
    vel.az = cap((last.az - first.az) / dt, 8);
    vel.el = this.rig.isTop ? 0 : cap((last.el - first.el) / dt, 3);
    const eq = this.rig.equivalentDistance();
    // Pan: at most about 1.5 screen widths of glide, whatever the zoom.
    const px = (last.x - first.x) / dt;
    const pz = (last.z - first.z) / dt;
    const slow = Math.min(1, (3.5 * eq) / Math.max(1e-6, Math.hypot(px, pz)));
    vel.x = px * slow;
    vel.z = pz * slow;
    // No momentum past a rubber band: those spring back instead.
    const [lo, hi] = this.rig.zoomLimits();
    if (eq >= hi || eq <= lo) vel.zoom = 0;
  }

  /** Elevation by `d` radians, with the rubber band. The 2D view stays straight down. */
  private tilt(d: number): void {
    if (this.rig.isTop) return;
    const v = this.rig.view;
    v.el = pushPast(v.el, d, EL_MIN, EL_MAX, EL_RUBBER);
  }

  /** Pinch: the distance factor, with rubber bands past the closest zoom and past the diorama threshold. */
  private pinch(factor: number): number {
    const [lo, hi] = this.rig.zoomLimits();
    const leq = Math.log(this.rig.equivalentDistance());
    return Math.exp(pushPast(leq, Math.log(factor), Math.log(lo), Math.log(hi), ZOOM_RUBBER) - leq);
  }

  /** Mouse wheel, toward the cursor: hard limits (no rubber band without a finger to let go). */
  private wheel(factor: number, at: Pt): void {
    const rig = this.rig;
    rig.grab();
    const [lo, hi] = rig.zoomLimits();
    const eq = rig.equivalentDistance();
    rig.pivot = at;
    rig.around(at, (v) => (v.dist *= THREE.MathUtils.clamp(eq * factor, lo, hi) / eq));
  }
}

/** Angle (radians, clockwise on screen) the line between two fingers turned. */
function turned(a: Pt[], b: Pt[]): number {
  const d = Math.atan2(b[1].y - b[0].y, b[1].x - b[0].x) - Math.atan2(a[1].y - a[0].y, a[1].x - a[0].x);
  return d > Math.PI ? d - 2 * Math.PI : d < -Math.PI ? d + 2 * Math.PI : d;
}
