import * as THREE from 'three';

/**
 * The one animation clock. Every animation reads `clock.now`, so shots can freeze or jump time
 * (`__twin.debug.setTime`, `pause`) and recordings can step it frame by frame.
 */
export class Clock {
  now = 0;
  dt = 0;
  paused = false;
  /** Seconds the page spent asleep (render on demand): decor loops run on `ambient`, which skips them. */
  idle = 0;
  /** Frames are drawn until this clock time (plus a short tail); see `wake`. */
  private awakeUntil = 0;
  private last = performance.now() / 1000;

  /**
   * Render on demand: keep drawing frames until clock time `until` (default: just this one), then for
   * `TAIL_S` more. Every Fade, ColorFade and Spring calls it for its own duration, so a transition keeps
   * the twin awake exactly as long as it runs.
   */
  wake(until = this.now): void {
    this.wakes++;
    if (until > this.awakeUntil) this.awakeUntil = until;
  }
  /** Counts wake calls: with the clock paused (shots), a frame is drawn only after a new one. */
  wakes = 0;

  /** True while something is changing (or within the tail after it stopped). */
  get awake(): boolean {
    return !this.paused && this.now <= this.awakeUntil + TAIL_S;
  }

  /** Clock time for decor loops (status LEDs, the camera scan, TV and strip patterns, haze drift): it
   * stands still while the twin sleeps, so they hold their pose and resume without a jump. */
  get ambient(): number {
    return this.now - this.idle;
  }

  /** A frame that was not drawn: decor time stands still. */
  sleep(): void {
    this.idle += this.dt;
  }

  /** Advance with real time (called once per animation frame). */
  tick(): void {
    const t = performance.now() / 1000;
    const real = Math.min(t - this.last, 0.1);
    this.last = t;
    this.dt = this.paused ? 0 : real;
    this.now += this.dt;
  }

  /** Advance by a fixed step (recordings). */
  step(dt: number): void {
    this.dt = dt;
    this.now += dt;
  }

  setTime(seconds: number): void {
    this.dt = 0;
    this.now = seconds;
    this.wake();
  }

  pause(): void {
    this.paused = true;
  }

  resume(): void {
    this.paused = false;
    this.last = performance.now() / 1000;
  }
}

/** Frames drawn after the last change (render on demand). */
export const TAIL_S = 0.25;

export const clock = new Clock();

export const linear = (t: number): number => clamp01(t);
export const easeOut = (t: number): number => 1 - Math.pow(1 - clamp01(t), 3);
export const easeIn = (t: number): number => Math.pow(clamp01(t), 3);
export const clamp01 = (t: number): number => (t < 0 ? 0 : t > 1 ? 1 : t);
export const smooth = (t: number): number => {
  t = clamp01(t);
  return t * t * (3 - 2 * t);
};
export const smoother = (t: number): number => {
  t = clamp01(t);
  return t * t * t * (t * (t * 6 - 15) + 10);
};
/** Critically damped spring response, normalized to land on 1 at t = 1. */
export const springEase = (t: number, w = 7): number => {
  t = clamp01(t);
  const s = (x: number) => 1 - (1 + w * x) * Math.exp(-w * x);
  return s(t) / s(1);
};

/** Time-driven scalar fade: value is a pure function of clock time. */
export class Fade {
  private from: number;
  private to: number;
  private t0 = -1e9;
  private dur = 0;
  constructor(
    value = 0,
    private ease: (t: number) => number = smooth,
  ) {
    this.from = value;
    this.to = value;
  }
  value(now = clock.now): number {
    if (this.dur <= 0) return this.to;
    return this.from + (this.to - this.from) * this.ease((now - this.t0) / this.dur);
  }
  get target(): number {
    return this.to;
  }
  set(target: number, duration: number, now = clock.now, ease?: (t: number) => number): void {
    if (target === this.to) return;
    this.from = this.value(now);
    this.to = target;
    this.t0 = now;
    this.dur = duration;
    if (ease) this.ease = ease;
    clock.wake(now + duration);
  }
  snap(value: number): void {
    if (value !== this.to || this.dur > 0) clock.wake();
    this.from = this.to = value;
    this.dur = 0;
  }
  done(now = clock.now): boolean {
    return this.dur <= 0 || now - this.t0 >= this.dur;
  }
}

/** Time-driven color fade (linear RGB, scaled by intensity). */
export class ColorFade {
  private from = new THREE.Color(0, 0, 0);
  private to = new THREE.Color(0, 0, 0);
  private t0 = -1e9;
  private dur = 0;
  private ease: (t: number) => number = smooth;
  private out = new THREE.Color();
  value(now = clock.now): THREE.Color {
    const k = this.dur <= 0 ? 1 : this.ease(clamp01((now - this.t0) / this.dur));
    return this.out.copy(this.from).lerp(this.to, k);
  }
  get target(): THREE.Color {
    return this.to;
  }
  set(target: THREE.Color, duration: number, now = clock.now, ease: (t: number) => number = smooth): void {
    if (target.equals(this.to)) return;
    this.from.copy(this.value(now));
    this.to.copy(target);
    this.t0 = now;
    this.dur = duration;
    this.ease = ease;
    clock.wake(now + duration);
  }
}

/** CSS cubic-bezier(x1, y1, x2, y2) easing. */
export function cubicBezier(x1: number, y1: number, x2: number, y2: number): (t: number) => number {
  const bez = (t: number, a: number, b: number) => 3 * a * t * (1 - t) * (1 - t) + 3 * b * t * t * (1 - t) + t * t * t;
  const dBez = (t: number, a: number, b: number) => 3 * a * (1 - t) * (1 - t) + 6 * (b - a) * t * (1 - t) + 3 * (1 - b) * t * t;
  return (x: number) => {
    x = clamp01(x);
    if (x === 0 || x === 1) return x;
    let t = x;
    for (let i = 0; i < 8; i++) {
      const err = bez(t, x1, x2) - x;
      const d = dBez(t, x1, x2);
      if (Math.abs(err) < 1e-6) break;
      if (Math.abs(d) < 1e-6) break;
      t = clamp01(t - err / d);
    }
    // Bisection fallback for flat spots.
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 30 && Math.abs(bez(t, x1, x2) - x) > 1e-5; i++) {
      t = (lo + hi) / 2;
      if (bez(t, x1, x2) < x) lo = t;
      else hi = t;
    }
    return bez(t, y1, y2);
  };
}

/** 0.6 s ease-in-out used for tab emphasis and fades (CSS ease-in-out). */
export const easeInOut = cubicBezier(0.42, 0, 0.58, 1);

/**
 * SwiftUI-style spring(response, dampingFraction) as a pure function of clock time. Retargeting keeps
 * position and velocity continuous.
 */
export class Spring {
  private to: number;
  private x0 = 0; // offset from target at t0
  private v0 = 0;
  private t0 = 0;
  private w = (2 * Math.PI) / 0.6;
  private z = 0.9;
  constructor(value = 0) {
    this.to = value;
  }
  get target(): number {
    return this.to;
  }
  private state(now: number): [number, number] {
    const t = Math.max(0, now - this.t0);
    const { w, z, x0, v0 } = this;
    if (x0 === 0 && v0 === 0) return [0, 0];
    if (z >= 1) {
      const e = Math.exp(-w * t);
      const B = v0 + w * x0;
      return [(x0 + B * t) * e, (B - w * (x0 + B * t)) * e];
    }
    const wd = w * Math.sqrt(1 - z * z);
    const e = Math.exp(-z * w * t);
    const B = (v0 + z * w * x0) / wd;
    const c = Math.cos(wd * t);
    const s = Math.sin(wd * t);
    const x = e * (x0 * c + B * s);
    const v = e * (-x0 * wd * s + B * wd * c) - z * w * x;
    return [x, v];
  }
  value(now = clock.now): number {
    const [x] = this.state(now);
    return this.to + (Math.abs(x) < 1e-4 ? 0 : x);
  }
  set(target: number, response: number, damping: number, now = clock.now): void {
    if (target === this.to) return;
    const [x, v] = this.state(now);
    const cur = this.to + x;
    this.to = target;
    this.x0 = cur - target;
    this.v0 = v;
    this.t0 = now;
    this.w = (2 * Math.PI) / response;
    this.z = damping;
    // Settled (within 1e-4 of an offset of 1) after about this long.
    clock.wake(now + response * (damping >= 1 ? 2.5 : 1.5 / damping));
  }
  snap(value: number): void {
    if (value !== this.to || this.x0 !== 0 || this.v0 !== 0) clock.wake();
    this.to = value;
    this.x0 = this.v0 = 0;
  }
  /** True until the spring has settled. */
  moving(now = clock.now): boolean {
    return Math.abs(this.state(now)[0]) >= 1e-4;
  }
}
