import * as THREE from 'three';
import type { Layout } from './types';
import type { CameraPreset, HapticStyle, Tab } from './bridge';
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
const ZOOM_MIN = 6; // meters, as seen through the 40 degree lens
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

/** Rubber band resistance: deltas pushing further past a limit shrink, so the overshoot stays under `c`. */
const resist = (over: number, c: number) => (over <= 0 ? 1 : 1 / Math.pow(1 + over / c, 2));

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
  // Momentum (free camera after a gesture): log zoom /s, azimuth and elevation rad/s. No panning.
  readonly vel = { zoom: 0, az: 0, el: 0 };
  /** What zoom closes in on during play: the building's center (or a framed zone's target). */
  private pivot = new THREE.Vector3();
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
   * The user moved the camera: keep the view where it is from now on. Play orbits a target locked on
   * the building: from a tab or preset framing the target moves along the line of sight to the point
   * nearest the building's center (the picture doesn't change), so orbit and zoom turn around the
   * building and it never slides across the screen. A framed zone or device keeps its own target.
   */
  grab(): void {
    if (this.intent.kind !== 'free') {
      this.azRef = this.view.az;
      this.quarter = 0;
      this.limit = null;
      const k = this.intent.kind;
      this.pivot.copy(this.view.target);
      if (k === 'tab' || k === 'preset' || k === 'login') this.lockOnBuilding();
    }
    this.flight = undefined;
    this.restore = undefined;
    this.intent = { kind: 'free' };
    this.checkMoved();
  }

  /**
   * Zoom by `f` (distance factor) toward the play pivot: the camera and target scale about it, so the
   * pivot (the building's center, or a framed zone) holds its place on screen.
   */
  zoomBy(f: number): void {
    const v = this.view;
    v.target.sub(this.pivot).multiplyScalar(f).add(this.pivot);
    v.dist *= f;
  }

  /** Re-express the view with its target on the line of sight, nearest the building's center. */
  private lockOnBuilding(): void {
    const v = this.view;
    const q = orientation(v.az, v.el);
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(q);
    const pos = v.target.clone().addScaledVector(fwd, -v.dist);
    const c = this.building.getCenter(new THREE.Vector3());
    c.y = Math.min(c.y, 1.5); // aim at room height, not the roof
    this.pivot.copy(c);
    const d = Math.max(1, c.clone().sub(pos).dot(fwd));
    v.target.copy(pos).addScaledVector(fwd, d);
    v.dist = d;
  }

  stopMomentum(): void {
    this.vel.zoom = this.vel.az = this.vel.el = 0;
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
    if (this.vel.az || this.vel.el || this.vel.zoom) return true;
    if (this.insetTop.moving(now) || this.insetBottom.moving(now) || this.pull.moving(now)) return true;
    const tilting = Math.abs(this.tiltTarget.pitch - this.tiltNow.pitch) > 1e-4 || Math.abs(this.tiltTarget.roll - this.tiltNow.roll) > 1e-4;
    if (tilting && (this.parallax || this.diorama)) return true;
    if (this.intent.kind === 'free') {
      const v = this.view;
      if (!this.isTop && (v.el < EL_MIN - 1e-5 || v.el > EL_MAX + 1e-5)) return true;
      const [lo, hi] = this.zoomLimits();
      const eq = this.equivalentDistance();
      if (eq < lo * (1 - 1e-5) || eq > hi * (1 + 1e-5)) return true;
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
      v.az += this.vel.az * dt;
      v.el += this.vel.el * dt;
      if (this.vel.zoom) this.zoomBy(Math.exp(this.vel.zoom * dt));
      const decay = Math.exp(-dt / MOMENTUM_TAU);
      this.vel.az *= decay;
      this.vel.el *= decay;
      this.vel.zoom *= decay;
      if (Math.abs(this.vel.az) < 1e-4 && Math.abs(this.vel.el) < 1e-4 && Math.abs(this.vel.zoom) < 1e-4) this.stopMomentum();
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
        this.zoomBy(Math.exp(Math.log(ceq / eq) * back));
        this.vel.zoom = 0;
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

  /** Where the orbit target may go: the building plus a meter. */
  targetBounds(): THREE.Box3 {
    if (!this.layout) return new THREE.Box3(new THREE.Vector3(-1e3, 0, -1e3), new THREE.Vector3(1e3, 50, 1e3));
    const { width: W, length: L, height: H } = this.layout.building;
    return new THREE.Box3(new THREE.Vector3(-1, 0, -L - 1), new THREE.Vector3(W + 1, H, 1));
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

  /** 6 m in; out to just past the overview (the toy diorama threshold, 9.3 and 9.6). */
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
}

const TAP_S = 0.45;
const DOUBLE_TAP_S = 0.32;
const LONG_PRESS_S = 0.6; // 9.6 comfy couch
const DIORAMA_HOLD_S = 0.5; // 9.6 toy diorama
const ZOOM_RUBBER = 0.1; // log units past a zoom limit (about 10%)
const EL_RUBBER = 6 * DEG;

/**
 * Touch and mouse play (design 9.3, revised): one-finger drag orbits the building (azimuth, and
 * elevation 20 to 70 degrees), pinch zooms toward it, two-finger twist turns the azimuth, each with
 * momentum and rubber bands. There is no panning: the model never slides across the screen. Taps,
 * double taps and long presses go to the rig's callbacks. Mouse: drag orbits, wheel zooms.
 * Time is the animation clock, so scripted touches (`input`) replay identically. Ignored while a
 * flight is in progress, so gestures never fight a fly-to.
 */
export class Gestures {
  private pts = new Map<number, { x: number; y: number }>();
  private ignore = false;
  private lastTap = { t: -1e9, x: 0, y: 0 };
  private down = { x: 0, y: 0, t: 0 };
  private moved = false;
  private longFired = false;
  private samples: Sample[] = [];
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
      this.input('down', e.pointerId, e.clientX, e.clientY);
    });
    dom.addEventListener('pointermove', (e) => this.input('move', e.pointerId, e.clientX, e.clientY));
    dom.addEventListener('pointerup', (e) => this.input('up', e.pointerId, e.clientX, e.clientY));
    dom.addEventListener('pointercancel', (e) => this.input('up', e.pointerId, e.clientX, e.clientY, true));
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
        this.wheel(Math.exp(e.deltaY * 0.0015));
      },
      { passive: false },
    );
  }

  /** One pointer event, from the DOM or a script (debug.touch). */
  input(phase: 'down' | 'move' | 'up', id: number, x: number, y: number, cancel = false): void {
    clock.wake();
    if (phase === 'down') this.onDown(id, x, y);
    else if (phase === 'move') this.onMove(id, x, y);
    else this.onUp(id, x, y, cancel);
  }

  private onDown(id: number, x: number, y: number): void {
    const now = clock.now;
    if (this.pts.size === 0) {
      this.ignore = this.rig.flying;
      this.moved = false;
      this.longFired = false;
      this.dioramaFired = false;
      this.pastHiSince = -1;
      this.down = { x, y, t: now };
      this.samples = [];
      if (!this.ignore) this.rig.stopMomentum();
    }
    this.pts.set(id, { x, y });
    if (this.pts.size === 2) {
      const [a, b] = [...this.pts.values()];
      this.pinchStart = Math.hypot(b.x - a.x, b.y - a.y);
      this.pinchedIn = false;
    }
  }

  private onMove(id: number, x: number, y: number): void {
    const prev = this.pts.get(id);
    if (!prev) return;
    const cur = { x, y };
    if (Math.hypot(cur.x - this.down.x, cur.y - this.down.y) > 6 || this.pts.size > 1) this.moved = true;
    const rig = this.rig;
    if (rig.diorama) {
      this.pts.set(id, cur);
      if (this.pts.size >= 2 && !this.pinchedIn) {
        const [a, b] = [...this.pts.values()];
        // Pinching back in (fingers apart, zooming in) drops the toy.
        if (Math.hypot(b.x - a.x, b.y - a.y) > this.pinchStart * 1.12) {
          this.pinchedIn = true;
          rig.onDioramaPinchIn?.();
        }
      }
      return;
    }
    if (this.ignore || rig.flying || !this.moved) {
      this.pts.set(id, cur);
      return;
    }
    const v = rig.view;
    if (this.pts.size === 1) {
      // One finger orbits: azimuth across, elevation (20 to 70 degrees, rubber band) up and down.
      rig.grab();
      v.az -= (cur.x - prev.x) * 0.006;
      if (!rig.isTop) this.tilt((cur.y - prev.y) * 0.004);
      this.pts.set(id, cur);
      this.sample();
      return;
    }
    // Two fingers: pinch zooms toward the locked target, a twist turns the azimuth.
    const ids = [...this.pts.keys()].slice(0, 2);
    if (!ids.includes(id)) return;
    const before = ids.map((i) => this.pts.get(i)!);
    this.pts.set(id, cur);
    const after = ids.map((i) => this.pts.get(i)!);
    rig.grab();
    const d0 = Math.hypot(before[1].x - before[0].x, before[1].y - before[0].y);
    const d1 = Math.hypot(after[1].x - after[0].x, after[1].y - after[0].y);
    if (d0 > 1 && d1 > 1) this.pinch(d0 / d1);
    const a0 = Math.atan2(before[1].y - before[0].y, before[1].x - before[0].x);
    const a1 = Math.atan2(after[1].y - after[0].y, after[1].x - after[0].x);
    let da = a1 - a0;
    if (da > Math.PI) da -= 2 * Math.PI;
    if (da < -Math.PI) da += 2 * Math.PI;
    v.az += da;
    this.sample();
  }

  private onUp(id: number, x: number, y: number, cancel: boolean): void {
    if (!this.pts.has(id)) return;
    this.pts.delete(id);
    if (this.pts.size > 0) {
      this.samples = []; // the remaining finger starts a fresh sample run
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
    if (this.pts.size === 1 && !this.moved && !this.longFired && now - this.down.t >= LONG_PRESS_S) {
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
    this.samples.push({ t: clock.now, leq: Math.log(this.rig.equivalentDistance()), az: v.az, el: v.el });
    if (this.samples.length > 24) this.samples.shift();
  }

  /** Fling: velocity over the last ~0.1 s of samples carries on as momentum. */
  private release(now: number): void {
    const s = this.samples;
    const last = s[s.length - 1];
    if (!last || now - last.t > 0.12) return; // held still before letting go
    let first = last;
    for (let i = s.length - 1; i >= 0 && last.t - s[i].t <= 0.1; i--) first = s[i];
    const dt = last.t - first.t;
    if (dt < 1 / 120) return;
    const vel = this.rig.vel;
    const cap = (x: number, m: number) => THREE.MathUtils.clamp(x, -m, m);
    vel.zoom = cap((last.leq - first.leq) / dt, 4);
    vel.az = cap((last.az - first.az) / dt, 8);
    vel.el = this.rig.isTop ? 0 : cap((last.el - first.el) / dt, 3);
    // No momentum past a rubber band: those spring back instead.
    const [lo, hi] = this.rig.zoomLimits();
    const eq = this.rig.equivalentDistance();
    if (eq >= hi || eq <= lo) vel.zoom = 0;
  }

  private tilt(d: number): void {
    const v = this.rig.view;
    const over = d > 0 ? v.el - EL_MAX : EL_MIN - v.el;
    v.el += d * resist(over, EL_RUBBER);
  }

  /** Pinch: zoom with rubber bands past 6 m and past the diorama threshold. */
  private pinch(factor: number): void {
    const rig = this.rig;
    const [lo, hi] = rig.zoomLimits();
    const leq = Math.log(rig.equivalentDistance());
    let d = Math.log(factor);
    const over = d > 0 ? leq - Math.log(hi) : Math.log(lo) - leq;
    d *= resist(over, ZOOM_RUBBER);
    rig.zoomBy(Math.exp(d));
  }

  /** Mouse wheel: hard limits (no rubber band without a finger to let go). */
  private wheel(factor: number): void {
    const rig = this.rig;
    rig.grab();
    const [lo, hi] = rig.zoomLimits();
    const eq = THREE.MathUtils.clamp(rig.equivalentDistance() * factor, lo, hi);
    rig.zoomBy(eq / rig.equivalentDistance());
  }
}
