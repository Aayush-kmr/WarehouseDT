import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { Layout } from './types';
import type { CameraPreset } from './bridge';
import { clock, springEase } from './clock';
import { P } from './scene/coords';

export const MARGIN = 0.04; // fraction of the view kept clear on every side
const NDC_LIMIT = 1 - 2 * MARGIN;
const IDLE_AFTER_S = 20;
const IDLE_SPEED = 0.012; // rad/s, barely noticeable

interface Shot {
  pos: THREE.Vector3;
  target: THREE.Vector3;
  fov: number;
}

interface Flight {
  from: Shot;
  to: Shot;
  t0: number;
  dur: number;
  arc: number;
}

/**
 * Camera presets, fitting, spring-like flights and touch limits. Flights are pure functions of the
 * animation clock, so frozen-time shots land exactly on the preset.
 */
export class CameraRig {
  readonly controls: OrbitControls;
  private flight?: Flight;
  private lastInteraction = 0;
  private presetName: CameraPreset | undefined = 'overview';
  private layout!: Layout;
  private building = new THREE.Box3();

  constructor(
    readonly camera: THREE.PerspectiveCamera,
    dom: HTMLElement,
  ) {
    this.controls = new OrbitControls(camera, dom);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.rotateSpeed = 0.6;
    this.controls.zoomSpeed = 0.8;
    this.controls.panSpeed = 0.7;
    this.controls.maxPolarAngle = Math.PI / 2 - 0.06; // never under the floor
    this.controls.minDistance = 1.5;
    this.controls.maxDistance = 80;
    this.controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
    this.controls.addEventListener('start', () => {
      this.flight = undefined;
      this.presetName = undefined;
      this.lastInteraction = clock.now;
    });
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
    return this.presetName;
  }

  /** Camera for a preset at the current aspect. */
  presetShot(name: CameraPreset): Shot {
    const { width: W, length: L } = this.layout.building;
    const zone = (id: string) => this.layout.zones.find((z) => z.id === id);
    const boxOf = (r: [number, number, number, number], h: number) => new THREE.Box3().setFromPoints([P(r[0], 0, r[1]), P(r[2], h, r[3])]);
    switch (name) {
      case 'overview':
        // 3/4 view from the front right, high.
        return this.fit(this.building, new THREE.Vector3(0.5, 1.0, 1.0), 32);
      case 'man_cave': {
        const r = zone('man_cave')?.rect ?? [W * 0.6, 0, W, L * 0.27];
        return this.fit(boxOf(r, 2.2), new THREE.Vector3(-0.25, 1.0, 1.0), 42);
      }
      case 'garage': {
        // From inside, looking at the door.
        const door = this.layout.openings.find((o) => o.id === 'garage_door');
        const r: [number, number, number, number] = door ? [door.from, 0, door.to, 2.5] : [0, 0, W / 2, 2.5];
        return this.fit(boxOf(r, (door?.height ?? 4) + 0.6), new THREE.Vector3(0.35, 0.32, -1), 50);
      }
      case 'parking': {
        const pts: THREE.Vector3[] = [];
        for (const b of this.layout.parking) {
          const [cx, cz] = b.center;
          const [w, l] = b.size;
          pts.push(P(cx - w / 2 - 0.3, 0, cz - l / 2 - 0.3), P(cx + w / 2 + 0.3, 1.6, cz + l / 2 + 0.3));
        }
        return this.fit(new THREE.Box3().setFromPoints(pts), new THREE.Vector3(-0.55, 1.15, -0.75), 38);
      }
    }
  }

  /**
   * Place the camera along `dir` (from target toward camera) so the box's projection fills the view
   * with the margin on its tighter axis and is centered on the other. Exact: in camera axes, each
   * corner gives linear constraints |r - a| <= L (z - b) on the camera offset (a, b), so the closest
   * feasible depth b and the centered a have closed forms. Works for any aspect ratio.
   */
  fit(box: THREE.Box3, dir: THREE.Vector3, fov: number): Shot {
    const back = dir.clone().normalize(); // camera looks along -back
    const fwd = back.clone().negate();
    const right = new THREE.Vector3().crossVectors(fwd, new THREE.Vector3(0, 1, 0)).normalize();
    const up = new THREE.Vector3().crossVectors(right, fwd).normalize();
    const tanV = Math.tan(THREE.MathUtils.degToRad(fov) / 2);
    const Lh = NDC_LIMIT * tanV * this.camera.aspect;
    const Lv = NDC_LIMIT * tanV;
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
    const a = (h.A + h.B) / 2;
    const c = (v.A + v.B) / 2;
    const pos = right.clone().multiplyScalar(a).addScaledVector(up, c).addScaledVector(fwd, b);
    const center = box.getCenter(new THREE.Vector3());
    const target = pos.clone().addScaledVector(fwd, center.clone().sub(pos).dot(fwd));
    return { pos, target, fov };
  }

  /** True if the building's projected bounds sit inside the view with the margin. */
  frameFits(): boolean {
    this.camera.updateMatrixWorld(true);
    return fits(this.camera, boxCorners(this.building), NDC_LIMIT + 1e-3);
  }

  /** Building's projected bounds in NDC (debugging the fit). */
  projectedBounds(): { x: [number, number]; y: [number, number] } {
    this.camera.updateMatrixWorld(true);
    const v = new THREE.Vector3();
    const out = { x: [Infinity, -Infinity] as [number, number], y: [Infinity, -Infinity] as [number, number] };
    for (const c of boxCorners(this.building)) {
      v.copy(c).project(this.camera);
      out.x = [Math.min(out.x[0], v.x), Math.max(out.x[1], v.x)];
      out.y = [Math.min(out.y[0], v.y), Math.max(out.y[1], v.y)];
    }
    return out;
  }

  goPreset(name: CameraPreset, instant = false): void {
    this.presetName = name;
    this.flyTo(this.presetShot(name), instant, 1.4, name === 'overview' ? 0 : 0.6);
  }

  /**
   * Fly to a device and come in close. `approach` is the side to look from (the device's facing, or
   * the room side of its wall); without it the current viewing direction is kept.
   */
  focus(point: THREE.Vector3, instant = false, approach?: THREE.Vector3): void {
    this.presetName = undefined;
    const dir = approach ? approach.clone().setY(0).normalize() : this.camera.position.clone().sub(this.controls.target);
    if (approach) dir.y = 0.75;
    dir.y = Math.max(dir.y, dir.length() * 0.45);
    dir.setLength(4.6);
    const pos = point.clone().add(dir);
    pos.y = Math.max(pos.y, 1.2);
    this.flyTo({ pos, target: point.clone(), fov: Math.min(this.camera.fov, 45) }, instant, 1.2, 1.2);
  }

  refit(): void {
    if (this.presetName && !this.flight) this.goPreset(this.presetName, true);
  }

  private flyTo(to: Shot, instant: boolean, dur: number, arc: number): void {
    this.lastInteraction = clock.now;
    if (instant) {
      this.flight = undefined;
      this.apply(to);
      return;
    }
    const from = { pos: this.camera.position.clone(), target: this.controls.target.clone(), fov: this.camera.fov };
    this.flight = { from, to, t0: clock.now, dur, arc };
  }

  private apply(s: Shot): void {
    // Zoom-out limit follows the farthest preset so a fitted view is never clamped.
    this.controls.maxDistance = Math.max(this.controls.maxDistance, s.pos.distanceTo(s.target) * 1.5);
    this.camera.position.copy(s.pos);
    this.controls.target.copy(s.target);
    if (this.camera.fov !== s.fov) {
      this.camera.fov = s.fov;
      this.camera.updateProjectionMatrix();
    }
    this.camera.lookAt(s.target);
  }

  get flying(): boolean {
    return !!this.flight;
  }

  update(now: number, dt: number): void {
    const f = this.flight;
    if (f) {
      const raw = (now - f.t0) / f.dur;
      const k = springEase(raw);
      // Swing around the moving target in spherical coordinates (distance eased in log space), so
      // the camera arcs over the room instead of cutting through it.
      const target = f.from.target.clone().lerp(f.to.target, k);
      const s0 = new THREE.Spherical().setFromVector3(f.from.pos.clone().sub(f.from.target));
      const s1 = new THREE.Spherical().setFromVector3(f.to.pos.clone().sub(f.to.target));
      let dTheta = s1.theta - s0.theta;
      if (dTheta > Math.PI) dTheta -= 2 * Math.PI;
      if (dTheta < -Math.PI) dTheta += 2 * Math.PI;
      const sph = new THREE.Spherical(
        Math.exp(THREE.MathUtils.lerp(Math.log(s0.radius), Math.log(s1.radius), k)),
        THREE.MathUtils.lerp(s0.phi, s1.phi, k),
        s0.theta + dTheta * k,
      );
      const pos = target.clone().add(new THREE.Vector3().setFromSpherical(sph));
      pos.y += Math.sin(Math.min(1, raw) * Math.PI) * f.arc;
      this.apply({ pos, target, fov: THREE.MathUtils.lerp(f.from.fov, f.to.fov, k) });
      if (raw >= 1) {
        this.flight = undefined;
        this.apply(f.to);
      }
      this.controls.update();
      return;
    }
    if (dt > 0 && now - this.lastInteraction > IDLE_AFTER_S) {
      const off = this.camera.position.clone().sub(this.controls.target);
      off.applyAxisAngle(new THREE.Vector3(0, 1, 0), dt * IDLE_SPEED);
      this.camera.position.copy(this.controls.target).add(off);
    }
    this.controls.update();
    this.clamp();
  }

  /** Never under the floor or through the roof; target stays in the building. */
  private clamp(): void {
    const { width: W, length: L, height: H } = this.layout.building;
    const t = this.controls.target;
    t.x = THREE.MathUtils.clamp(t.x, -1, W + 1);
    t.z = THREE.MathUtils.clamp(t.z, -L - 1, 1);
    t.y = THREE.MathUtils.clamp(t.y, 0, H - 0.3);
    const c = this.camera.position;
    c.y = Math.max(c.y, 0.3);
    const inside = c.x > 0 && c.x < W && c.z < 0 && c.z > -L;
    if (inside && Math.abs(c.y - H) < 0.4) c.y = c.y < H ? H - 0.4 : H + 0.4;
  }

  noteInteraction(): void {
    this.lastInteraction = clock.now;
  }

  /** Pretend the last touch was long ago, so the idle drift starts now (recordings). */
  forceIdle(): void {
    this.lastInteraction = -1e9;
  }
}

function boxCorners(b: THREE.Box3): THREE.Vector3[] {
  const out: THREE.Vector3[] = [];
  for (const x of [b.min.x, b.max.x]) for (const y of [b.min.y, b.max.y]) for (const z of [b.min.z, b.max.z]) out.push(new THREE.Vector3(x, y, z));
  return out;
}

function fits(cam: THREE.Camera, corners: THREE.Vector3[], limit: number): boolean {
  const v = new THREE.Vector3();
  const inv = cam.matrixWorldInverse;
  for (const c of corners) {
    if (v.copy(c).applyMatrix4(inv).z > -0.05) return false; // behind the camera
    v.copy(c).project(cam);
    if (Math.abs(v.x) > limit || Math.abs(v.y) > limit) return false;
  }
  return true;
}
