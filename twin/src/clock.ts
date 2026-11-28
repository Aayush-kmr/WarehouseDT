import * as THREE from 'three';

/**
 * The one animation clock. Every animation reads `clock.now`, so shots can freeze or jump time
 * (`__twin.debug.setTime`, `pause`) and recordings can step it frame by frame.
 */
export class Clock {
  now = 0;
  dt = 0;
  paused = false;
  private last = performance.now() / 1000;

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
  }

  pause(): void {
    this.paused = true;
  }

  resume(): void {
    this.paused = false;
    this.last = performance.now() / 1000;
  }
}

export const clock = new Clock();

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
  constructor(value = 0, private ease: (t: number) => number = smooth) {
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
  set(target: number, duration: number, now = clock.now): void {
    if (target === this.to) return;
    this.from = this.value(now);
    this.to = target;
    this.t0 = now;
    this.dur = duration;
  }
  snap(value: number): void {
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
  private out = new THREE.Color();
  value(now = clock.now): THREE.Color {
    const k = this.dur <= 0 ? 1 : smooth((now - this.t0) / this.dur);
    return this.out.copy(this.from).lerp(this.to, k);
  }
  get target(): THREE.Color {
    return this.to;
  }
  set(target: THREE.Color, duration: number, now = clock.now): void {
    if (target.equals(this.to)) return;
    this.from.copy(this.value(now));
    this.to.copy(target);
    this.t0 = now;
    this.dur = duration;
  }
}
