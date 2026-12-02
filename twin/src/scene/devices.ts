import * as THREE from 'three';
import { CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import type { Device, HAState, Layout } from '../types';
import { consoleOn, isOn, num, type StateStore } from '../state';
import { clock, ColorFade, easeIn, easeInOut, easeOut, Fade, linear } from '../clock';
import { P } from './coords';
import { REFLECT_LAYER } from './reflection';
import {
  coneMaterial,
  frustumMaterial,
  lightConeMaterial,
  lightPool,
  outlineMaterial,
  rimMaterial,
  rippleMaterial,
  stripMaterial,
  stripPoolMaterial,
  stripUniforms,
  tvColorAt,
  tvScreenMaterial,
} from './fx';

export type AirLevel = 'good' | 'moderate' | 'poor' | 'unknown';

/** Scene services a device view can use. */
export interface Env {
  layout: Layout;
  setGarage(target: number, state: string, hasPosition: boolean): void;
  /** Garage slide preview (9.5): lift 0..0.15, or null to drop back. */
  previewGarage(f: number | null): void;
  setHeating(on: boolean): void;
  setAirQuality(level: AirLevel, ppm: number): void;
  /** Real-time light from the shared budget; undefined when spent. */
  allocLight<T extends THREE.Light>(make: () => T, wantsShadow: boolean): T | undefined;
  bloom(obj: THREE.Object3D): void;
  security(): boolean;
  cameraPosition(): THREE.Vector3;
  reduceMotion(): boolean;
  /** Glow tab weight shared by every light cone. */
  coneAmount: { value: number };
}

export interface DeviceView {
  device: Device;
  root: THREE.Object3D;
  /** Entity IDs this view reads (primary first). */
  entities: string[];
  /** Size framed by a fly-to (meters). */
  extent: number;
  /** 1 while selected (fades): the device's own materials skip the selection dim. */
  self: { value: number };
  update(store: StateStore): void;
  tick(now: number, dt: number): void;
  setSelected(on: boolean): void;
  /** Device color (design 1.1) for the selection rim. */
  color(): THREE.Color;
  /** Mood wave: shift to this color once `at` is reached (lights only). */
  mood?(color: THREE.Color, at: number, fade: number): void;
  /** Parking high bays: fixture opacity (they fade with the roof when seen from above). */
  setFixtureOpacity?(o: number): void;
  /** Thermostat: how much it is heating (0..1) and the heater area for the shimmer. */
  heat?: { level(now: number): number; box: THREE.Box3 };
  /**
   * Live preview (9.5): show these attributes before Home Assistant confirms them; null clears it and
   * returns to the last real state. A real state (update) replaces the preview. Visual only.
   */
  preview?(attrs: Record<string, unknown> | null, store: StateStore): void;
  /** Party egg (9.6): rainbow chase override, k 0..1, this light's hue 0..1. Visual only. */
  party?(k: number, hue: number, time: number): void;
  /** Debug and tests: the shown level (lights, strip, heat, soundbar) and whether a preview is up. */
  probe?(now: number): { level: number; previewing: boolean };
  /** Render on demand: true while a one-off animation runs that no Fade covers (a motion ring, a volume pop). */
  busy?(now: number): boolean;
}

/** A real state with preview attributes on top. A previewed color replaces every other color form. */
export function previewState(real: HAState | undefined, attrs: Record<string, unknown>, entityId: string): HAState {
  const base = { ...(real?.attributes ?? {}) };
  const colorKeys = ['rgb_color', 'hs_color', 'xy_color', 'color_temp_kelvin', 'color_temp'];
  if (colorKeys.some((k) => k in attrs)) for (const k of colorKeys) delete base[k];
  const attributes = { ...base, ...attrs };
  let state = real?.state ?? 'off';
  if ('brightness' in attrs) state = num(attrs['brightness'], 0) > 0 ? 'on' : 'off';
  else if (colorKeys.some((k) => k in attrs)) state = 'on';
  return { entity_id: entityId, state, attributes };
}

/** Motion 13 timing for a preview that is cleared (the call failed or the slide was let go). */
const PREVIEW_CLEAR_S = 0.3;
/** Previews follow the finger: no 150 ms throttle, only a one-frame smoothing. */
const PREVIEW_S = 0.05;

// --- Thresholds (tune once real sensor ranges are known) ---------------------
// CO in ppm (design 1.1): good under 9, warn 9 to 29, danger 30+.
export const CO_MODERATE_PPM = 9;
export const CO_POOR_PPM = 30;

// Device colors (design 1.1).
const C = {
  media: new THREE.Color(0x7c8cff),
  heat: new THREE.Color(0xff8a3d),
  idleCool: new THREE.Color(0x6fa8ff),
  good: new THREE.Color(0x34d399),
  warn: new THREE.Color(0xffb020),
  danger: new THREE.Color(0xff4d5e),
  sensor: new THREE.Color(0x5ee6c8),
  camera: new THREE.Color(0xc9d1e6),
  motion: new THREE.Color(0xffd166),
  garage: new THREE.Color(0x5ac8fa),
  grey: new THREE.Color(0x8a93a8),
};
export const CO_COLORS = { good: C.good, moderate: C.warn, poor: C.danger, unknown: C.good };

const DEFAULT_LIGHT = new THREE.Color(0xffc890);

export function lightColor(s: HAState | undefined): THREE.Color {
  const a = s?.attributes ?? {};
  const rgb = a['rgb_color'];
  if (Array.isArray(rgb) && rgb.length >= 3) {
    return new THREE.Color().setRGB(num(rgb[0]) / 255, num(rgb[1]) / 255, num(rgb[2]) / 255, THREE.SRGBColorSpace);
  }
  const hs = a['hs_color'];
  if (Array.isArray(hs) && hs.length >= 2) {
    return new THREE.Color().setHSL(num(hs[0]) / 360, num(hs[1]) / 100, 0.5, THREE.SRGBColorSpace);
  }
  const kelvin = num(a['color_temp_kelvin'], 0);
  if (kelvin > 0) return kelvinToColor(kelvin);
  const mired = num(a['color_temp'], 0);
  if (mired > 0) return kelvinToColor(1e6 / mired);
  return DEFAULT_LIGHT.clone();
}

/** 2700 K `lightWarm` to 6500 K `lightCool`, a touch warmer than true white for the cozy look. */
function kelvinToColor(k: number): THREE.Color {
  const t = THREE.MathUtils.clamp((k - 2200) / (6500 - 2200), 0, 1);
  return new THREE.Color(0xffa04a).lerp(new THREE.Color(0xdce8ff), t);
}

const brightness = (s: HAState | undefined): number =>
  isOn(s) ? THREE.MathUtils.clamp(num(s?.attributes['brightness'], 255) / 255, 0.05, 1) : 0;

function stripMode(effect: unknown): number {
  const e = typeof effect === 'string' ? effect.toLowerCase() : '';
  if (!e || e === 'none' || e === 'solid') return 0;
  if (/rainbow|colorloop|color loop|cycle|party/.test(e)) return 1;
  if (/pulse|breath|fade|strobe/.test(e)) return 2;
  return 3; // chase, running, scan, anything else that moves
}

function valueLabel(): { obj: CSS2DObject; set(text: string): void } {
  const el = document.createElement('div');
  el.className = 'value-label';
  const obj = new CSS2DObject(el);
  return { obj, set: (t) => (el.textContent = t) };
}

const hitbox = (size: number) => {
  const m = new THREE.Mesh(new THREE.SphereGeometry(size, 8, 6), new THREE.MeshBasicMaterial({ visible: false }));
  m.name = 'hitbox';
  return m;
};

function meshesWith(root: THREE.Object3D | undefined, matName: string): THREE.Mesh[] {
  const out: THREE.Mesh[] = [];
  root?.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh && !Array.isArray(m.material) && m.material.name === matName) out.push(m);
  });
  return out;
}

/** Clone the named material on these meshes so each device drives its own. */
function ownMaterial(meshes: THREE.Mesh[]): THREE.MeshStandardMaterial | undefined {
  if (!meshes.length) return undefined;
  const mat = (meshes[0].material as THREE.MeshStandardMaterial).clone();
  mat.emissive.set(0x000000);
  mat.emissiveIntensity = 1;
  for (const m of meshes) m.material = mat;
  return mat;
}

/** Wall the device is mounted on, as an inward normal (three.js world, xz). */
function wallNormal(d: Device, layout: Layout): THREE.Vector3 {
  const [x, , z] = d.position;
  const { width: W, length: L } = layout.building;
  const dist = { left: x, right: W - x, front: z, back: L - z };
  const wall = (Object.keys(dist) as (keyof typeof dist)[]).reduce((a, b) => (dist[a] <= dist[b] ? a : b));
  return { left: new THREE.Vector3(1, 0, 0), right: new THREE.Vector3(-1, 0, 0), front: new THREE.Vector3(0, 0, -1), back: new THREE.Vector3(0, 0, 1) }[wall];
}

/**
 * Builds the view for one device. `fixture` is the model's fixture_<id> node (if any); `anchor` is
 * where the model placed it. The view root sits at the anchor so the fixture keeps its offset, then
 * moves to the device's current position.
 */
export function createDeviceView(
  device: Device,
  env: Env,
  parent: THREE.Object3D,
  fixture: THREE.Object3D | undefined,
  anchor: THREE.Vector3 | undefined,
): DeviceView {
  const root = new THREE.Group();
  root.name = `device_${device.id}`;
  root.position.copy(anchor ?? P(...device.position));
  parent.add(root);
  root.updateMatrixWorld(true);
  if (fixture) {
    // Every fixture material becomes the device's own, so selection can exempt it from the dim.
    fixture.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && !Array.isArray(m.material) && o.name !== 'rim' && o.name !== 'outline') m.material = m.material.clone();
    });
    root.attach(fixture);
  }
  root.position.copy(P(...device.position));
  const y = device.position[1];
  const entities = [device.entity_id, ...Object.values(device.related ?? {})];
  const primary = (store: StateStore) => store.get(device.entity_id);
  const self = { value: 0 };

  // Framed size for fly-tos: the fixture's size, at least 1.2 m so small devices keep some context.
  let extent = 1.2;
  if (fixture) {
    const s = new THREE.Box3().setFromObject(fixture).getSize(new THREE.Vector3());
    extent = Math.max(1.2, Math.min(7, Math.max(s.x, s.y, s.z)));
  }

  // Selection: a 2 pt outline (inverted hull) and a fresnel rim in the device color.
  const rimMat = rimMaterial();
  const outMat = outlineMaterial();
  const sources: THREE.Mesh[] = [];
  fixture?.traverse((o) => (o as THREE.Mesh).isMesh && o.name !== 'rim' && o.name !== 'outline' && sources.push(o as THREE.Mesh));
  const overlays = sources.flatMap((src) => {
    // Glowing faces and flat parts get no hull: it would cover their face.
    const matName = (src.material as THREE.Material).name;
    if (/^(tv_screen|led_strip|fixture_lens|status_led|thermostat_display)/.test(matName)) return [];
    src.geometry.computeBoundingBox();
    const size = src.geometry.boundingBox!.getSize(new THREE.Vector3()).multiply(src.getWorldScale(new THREE.Vector3()));
    if (Math.min(size.x, size.y, size.z) < 0.004) return [];
    const r = new THREE.Mesh(src.geometry, rimMat);
    r.name = 'rim';
    r.renderOrder = 5;
    const o = new THREE.Mesh(src.geometry, outMat);
    o.name = 'outline';
    o.renderOrder = 4;
    r.visible = o.visible = false;
    src.add(r, o);
    return [r, o];
  });
  const selRing = lightPool(1.4, 1.4);
  selRing.position.y = -y + 0.014;
  selRing.visible = false;
  root.add(selRing);
  const selFade = new Fade(0);
  let colorOf: () => THREE.Color = () => C.grey;

  const base: Pick<DeviceView, 'device' | 'root' | 'entities' | 'setSelected' | 'extent' | 'self' | 'color'> = {
    device,
    root,
    entities,
    extent,
    self,
    setSelected(on) {
      selFade.set(on ? 1 : 0, 0.3);
    },
    color: () => colorOf(),
  };
  const selColor = new THREE.Color();
  const tickSelect = (now: number) => {
    const s = selFade.value(now);
    self.value = s;
    const on = s > 0.001;
    for (const r of overlays) r.visible = on;
    selRing.visible = on;
    selColor.copy(colorOf());
    rimMat.uniforms.uAmount.value = s;
    rimMat.uniforms.uColor.value.copy(selColor);
    outMat.uniforms.uAmount.value = s;
    outMat.uniforms.uColor.value.copy(selColor);
    selRing.material.color.copy(selColor).multiplyScalar(0.35 * s);
  };

  let view: DeviceView;
  switch (device.kind) {
    case 'light':
    case 'switch': {
      const lens = ownMaterial(meshesWith(fixture, 'fixture_lens'));
      // Lenses glow (bloom) but stay out of the floor reflection: their hard rectangles read as square
      // patches on the floor. The soft round pool is the light on the floor.
      meshesWith(fixture, 'fixture_lens').forEach((m) => {
        env.bloom(m);
        m.layers.disable(REFLECT_LAYER);
      });
      const isManCave = device.zone === 'man_cave';
      const spot = env.allocLight(() => {
        const l = new THREE.SpotLight(0xffffff, 0, 0, isManCave ? 0.85 : 0.8, 0.85, 2);
        l.position.set(0, -0.05, 0);
        return l;
      }, !isManCave);
      if (spot) {
        root.add(spot, spot.target);
        spot.target.position.set(0, -y, 0);
        if (spot.castShadow) {
          spot.shadow.mapSize.set(1024, 1024);
          spot.shadow.bias = -0.0004;
          spot.shadow.normalBias = 0.03;
          spot.shadow.camera.near = 0.5;
          spot.shadow.camera.far = y + 1;
          spot.shadow.radius = 2.5;
        }
      }
      const poolSize = Math.max(2.5, y * 1.35);
      const pool = lightPool(poolSize, poolSize);
      pool.position.y = -y + 0.012;
      // Glow tab light cone: from the fixture to the floor.
      const coneMat = lightConeMaterial(env.coneAmount);
      const coneGeo = new THREE.CylinderGeometry(0.16, 0.36 * y, y - 0.1, 40, 1, true);
      coneGeo.translate(0, -(y - 0.1) / 2 - 0.08, 0);
      const cone = new THREE.Mesh(coneGeo, coneMat);
      cone.renderOrder = 6;
      cone.name = 'light_cone';
      root.add(pool, cone);
      if (!fixture) {
        const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.12, 16, 12), new THREE.MeshStandardMaterial({ color: 0x222222 }));
        root.add(bulb);
      }
      root.add(hitbox(0.5));
      // Ceiling high bays over the parking (not the man cave pendant) fade with the roof.
      const fadeMats: THREE.Material[] = [];
      if (!isManCave) {
        fixture?.traverse((o) => {
          const m = o as THREE.Mesh;
          if (m.isMesh && o.name !== 'rim' && o.name !== 'outline' && !Array.isArray(m.material)) {
            m.material.userData.fades = true; // see Renderer.compile and setupWarehouse
            m.material.forceSinglePass = true;
            fadeMats.push(m.material);
          }
        });
      }
      let fixtureOpacity = 1;
      const setFixtureOpacity = (o: number) => {
        if (Math.abs(o - fixtureOpacity) < 1e-3 || !fadeMats.length) return;
        fixtureOpacity = o;
        const transparent = o < 0.999;
        for (const mat of fadeMats) {
          if (mat.transparent !== transparent) {
            mat.transparent = transparent;
            mat.depthWrite = !transparent;
            mat.needsUpdate = true;
          }
          mat.opacity = o;
          mat.visible = o > 0.01;
        }
      };
      const level = new Fade(0);
      const color = new ColorFade();
      let on = false;
      let moodAt = Infinity;
      let moodFade = 0.35;
      const moodColor = new THREE.Color();
      const out = new THREE.Color();
      let current = DEFAULT_LIGHT.clone();
      let previewing = false;
      let partyK = 0;
      const partyColor = new THREE.Color();
      colorOf = () => current;
      view = {
        ...base,
        setFixtureOpacity,
        update(store) {
          const s = primary(store);
          const next = brightness(s);
          const nowOn = next > 0;
          if (previewing) {
            // The real state takes over from the preview without a second ramp.
            previewing = false;
            level.set(next, 0.2, clock.now, linear);
          } else if (nowOn !== on) level.set(next, nowOn ? 0.35 : 0.25, clock.now, nowOn ? easeOut : easeIn);
          // Motion 12: ramp on 0.35 s ease-out, off 0.25 s ease-in. Motion 15: brightness 0.2 s linear.
          else level.set(next, 0.2, clock.now, linear);
          on = nowOn;
          moodAt = Infinity;
          current = lightColor(s);
          color.set(current, env.reduceMotion() ? 0.3 : 0.35, clock.now, easeInOut);
        },
        preview(attrs, store) {
          const real = primary(store);
          if (!attrs) {
            if (!previewing) return;
            previewing = false;
            level.set(brightness(real), PREVIEW_CLEAR_S, clock.now, easeOut);
            color.set(lightColor(real), PREVIEW_CLEAR_S, clock.now, easeOut);
            return;
          }
          previewing = true;
          const s = previewState(real, attrs, device.entity_id);
          level.set(brightness(s), PREVIEW_S, clock.now, linear);
          color.set(lightColor(s), PREVIEW_S, clock.now, linear);
        },
        party(k, hue) {
          partyK = k;
          partyColor.setHSL(hue, 0.95, 0.55);
        },
        probe: (now) => ({ level: level.value(now), previewing }),
        mood(c, at, fade) {
          moodColor.copy(c);
          moodAt = at;
          moodFade = fade;
        },
        tick(now) {
          if (now >= moodAt) {
            color.set(moodColor, moodFade, moodAt, easeInOut);
            if (level.target < 0.6) level.set(0.6, moodFade, moodAt, easeInOut);
            current = moodColor.clone();
            moodAt = Infinity;
          }
          out.copy(color.value(now)).multiplyScalar(level.value(now));
          if (partyK > 0.001) out.lerp(partyColor, partyK);
          if (lens) {
            lens.emissive.copy(out);
            lens.emissiveIntensity = 7;
          }
          if (spot) {
            spot.color.copy(out);
            // Lights stay in the scene at intensity 0: toggling visibility would recompile shaders.
            spot.intensity = isManCave ? 90 : 230;
          }
          const lit = out.r + out.g + out.b > 0.002;
          pool.visible = lit;
          pool.material.color.copy(out).multiplyScalar(spot ? 0.22 : 0.5);
          cone.visible = lit && env.coneAmount.value > 0.001;
          coneMat.uniforms.uColor.value.copy(out);
          tickSelect(now);
        },
      };
      break;
    }
    case 'light_strip': {
      const u = stripUniforms();
      const len = device.length ?? 1.5;
      const leds = meshesWith(fixture, 'led_strip');
      const ledMat = stripMaterial(u);
      ledMat.name = 'led_strip';
      for (const m of leds) {
        m.material = ledMat;
        env.bloom(m);
      }
      const poolGeo = new THREE.PlaneGeometry(len + 1.2, 1.5);
      const pool = new THREE.Mesh(poolGeo, stripPoolMaterial(u));
      pool.rotation.x = -Math.PI / 2;
      if (device.axis !== 'x') pool.rotation.z = Math.PI / 2;
      pool.position.y = -y + 0.013;
      pool.renderOrder = 2;
      root.add(pool, hitbox(0.4));
      const glow = env.allocLight(() => new THREE.PointLight(0xffffff, 0, 3.5, 2), false);
      if (glow) {
        glow.position.set(0, -y + 0.12, 0);
        root.add(glow);
      }
      // UV.x of the LED mesh and the pool runs along +axis in layout terms (x, or z toward the back).
      const axis = device.axis === 'x' ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, -1);
      const lvl = new Fade(0);
      const sweep = new Fade(1, easeInOut);
      const tmp = new THREE.Color();
      const partyTmp = new THREE.Color();
      let current = new THREE.Color(1, 1, 1);
      let mode = 0;
      let moodAt = Infinity;
      let moodFade = 0.35;
      const moodColor = new THREE.Color();
      let first = true;
      let previewing = false;
      const pulse = new Fade(-1, linear);
      colorOf = () => current;
      const setSweepDir = () => {
        const w = root.getWorldPosition(new THREE.Vector3());
        const cam = env.cameraPosition();
        const a = w.clone().addScaledVector(axis, -len / 2).distanceTo(cam);
        const b = w.clone().addScaledVector(axis, len / 2).distanceTo(cam);
        u.uSweepDir.value = a <= b ? 1 : -1;
      };
      /** Motion 17: the new color travels from the end nearest the camera (0.3 s cross-fade with Reduce Motion). */
      const sweepTo = (c: THREE.Color, at: number, dur?: number) => {
        if (c.equals(u.uColor.value) && sweep.done(at)) return;
        u.uColorPrev.value.copy(currentStripColor(u, sweep.value(at)));
        u.uColor.value.copy(c);
        const reduce = env.reduceMotion();
        if (reduce || dur !== undefined) u.uSweepDir.value = 0;
        else setSweepDir();
        sweep.snap(0);
        sweep.set(1, dur ?? (reduce ? 0.3 : 0.6), at, easeInOut);
      };
      view = {
        ...base,
        update(store) {
          const s = primary(store);
          mode = isOn(s) ? stripMode(s?.attributes['effect']) : 0;
          moodAt = Infinity;
          const shown = u.uColor.value.clone();
          current = lightColor(s);
          if (first) {
            u.uColor.value.copy(current);
            u.uColorPrev.value.copy(current);
            first = false;
          } else if (previewing && colorClose(shown, current)) {
            // 9.5: the strip already shows the confirmed color; the sweep (motion 17) plays as a bright
            // band travelling from the end nearest the camera.
            if (!env.reduceMotion()) {
              setSweepDir();
              pulse.snap(0);
              pulse.set(1.0001, 0.6, clock.now, easeInOut);
            }
          } else sweepTo(current, clock.now);
          const wasPreview = previewing;
          previewing = false;
          const next = brightness(s);
          if (wasPreview) {
            lvl.set(next, 0.2, clock.now, linear);
            return;
          }
          const wasOn = lvl.target > 0;
          if (wasOn !== next > 0) lvl.set(next, next > 0 ? 0.35 : 0.25, clock.now, next > 0 ? easeOut : easeIn);
          else lvl.set(next, 0.2, clock.now, linear);
        },
        mood(c, at, fade) {
          moodColor.copy(c);
          moodAt = at;
          moodFade = fade;
        },
        preview(attrs, store) {
          const real = primary(store);
          if (!attrs) {
            if (!previewing) return;
            previewing = false;
            sweepTo(lightColor(real), clock.now, PREVIEW_CLEAR_S);
            lvl.set(brightness(real), PREVIEW_CLEAR_S, clock.now, easeOut);
            return;
          }
          previewing = true;
          const s = previewState(real, attrs, device.entity_id);
          // The color follows the thumb directly: no sweep while dragging.
          const c = lightColor(s);
          u.uColor.value.copy(c);
          u.uColorPrev.value.copy(c);
          sweep.snap(1);
          lvl.set(brightness(s), PREVIEW_S, clock.now, linear);
        },
        party(k, _hue, time) {
          u.uParty.value = k;
          u.uPartyTime.value = time;
        },
        probe: (now) => ({ level: lvl.value(now), previewing }),
        tick(now) {
          u.uPulse.value = pulse.value(now) > 1 ? -1 : pulse.value(now);
          if (now >= moodAt) {
            sweepTo(moodColor, moodAt, moodFade);
            current = moodColor.clone();
            mode = 0;
            if (lvl.target < 0.5) lvl.set(0.7, moodFade, moodAt, easeInOut);
            moodAt = Infinity;
          }
          // Effects (rainbow, pulse, chase) are decor loops on the ambient clock.
          const at = clock.ambient;
          u.uTime.value = at;
          u.uMode.value = mode;
          u.uSweep.value = sweep.value(now);
          u.uLevel.value = lvl.value(now);
          const party = u.uParty.value;
          pool.visible = u.uLevel.value > 0.001 || party > 0.001;
          if (glow) {
            if (mode === 1) tmp.setHSL((((0.45 - at * 0.22) % 1) + 1) % 1, 0.85, 0.5);
            else tmp.copy(currentStripColor(u, u.uSweep.value));
            let level = u.uLevel.value * (mode === 2 ? 0.6 + 0.4 * Math.sin(at * 2.6) : 1);
            if (party > 0.001) {
              tmp.lerp(partyTmp.setHSL((((u.uPartyTime.value * 0.55) % 1) + 1) % 1, 0.9, 0.5), party);
              level = THREE.MathUtils.lerp(level, 0.9, party);
            }
            glow.color.copy(tmp);
            glow.intensity = level * 3.5;
          }
          tickSelect(now);
        },
      };
      break;
    }
    case 'garage_door': {
      root.add(hitbox(1.2));
      let lastState = '';
      let moving = false;
      let open = false;
      colorOf = () => (moving ? C.warn : open ? C.good : C.garage);
      view = {
        ...base,
        update(store) {
          const s = primary(store);
          if (!s) return;
          const pos = s.attributes['current_position'];
          let target: number;
          if (typeof pos === 'number') target = pos / 100;
          else if (s.state === 'open' || s.state === 'opening') target = 1;
          else target = 0;
          moving = s.state === 'opening' || s.state === 'closing';
          open = s.state === 'open';
          env.setGarage(target, s.state !== lastState ? s.state : '', typeof pos === 'number');
          lastState = s.state;
        },
        preview(attrs) {
          if (!attrs) return env.previewGarage(null);
          const pos = num(attrs['current_position'], NaN);
          if (Number.isFinite(pos)) env.previewGarage(pos / 100);
        },
        tick: (now) => tickSelect(now),
      };
      break;
    }
    case 'tv': {
      const screens = meshesWith(fixture, 'tv_screen');
      const mat = tvScreenMaterial();
      mat.name = 'tv_screen';
      for (const m of screens) {
        m.material = mat;
        env.bloom(m);
      }
      const facing = new THREE.Vector3(device.facing?.[0] ?? 1, 0, -(device.facing?.[1] ?? 0)).normalize();
      const area = env.allocLight(() => new THREE.RectAreaLight(0xffffff, 0, 1.4, 0.8), false);
      if (area) {
        area.position.copy(facing.clone().multiplyScalar(0.05));
        area.lookAt(root.position.clone().add(facing));
        root.add(area);
      }
      const pool = lightPool(3.2, 2.6);
      pool.position.copy(facing.clone().multiplyScalar(1.5));
      pool.position.y = -y + 0.02;
      root.add(pool, hitbox(0.6));
      const on = new Fade(0);
      const tmp = new THREE.Color();
      colorOf = () => C.media;
      view = {
        ...base,
        update(store) {
          const o = isOn(primary(store));
          on.set(o ? 1 : 0, o ? 0.35 : 0.25, clock.now, o ? easeOut : easeIn);
        },
        tick(now) {
          const k = on.value(now);
          // The picture is a decor loop: it holds still while nothing else changes (render on demand).
          const t = clock.ambient;
          mat.uniforms.uTime.value = t;
          mat.uniforms.uOn.value = k;
          tvColorAt(t, tmp);
          if (area) {
            area.color.copy(tmp);
            area.intensity = k * 5;
          }
          pool.visible = k > 0.001;
          pool.material.color.copy(tmp).multiplyScalar(k * 0.2);
          tickSelect(now);
        },
      };
      break;
    }
    case 'soundbar': {
      // Design 5.3: a subtle 1 pt emissive line on the bar when on; nothing else.
      const led = ownMaterial(meshesWith(fixture, 'status_led'));
      meshesWith(fixture, 'status_led').forEach((m) => env.bloom(m));
      root.add(hitbox(0.35));
      const on = new Fade(0);
      // Volume preview (9.5): the line pulses at the new level, then settles back to its steady glow.
      const vol = new Fade(0);
      const preview = new Fade(0);
      let lastPop = -1e9;
      colorOf = () => C.media;
      view = {
        ...base,
        update(store) {
          const o = isOn(primary(store));
          on.set(o ? 1 : 0, o ? 0.35 : 0.25, clock.now, o ? easeOut : easeIn);
          preview.set(0, 0.4, clock.now, easeInOut);
        },
        preview(attrs) {
          if (!attrs) {
            preview.set(0, PREVIEW_CLEAR_S, clock.now, easeOut);
            return;
          }
          const v = num(attrs['volume_level'], NaN);
          if (!Number.isFinite(v)) return;
          if (Math.abs(v - vol.target) > 0.005) lastPop = clock.now;
          vol.set(THREE.MathUtils.clamp(v, 0, 1), PREVIEW_S, clock.now, linear);
          preview.set(1, 0.15, clock.now, easeOut);
        },
        busy: (now) => now - lastPop < 1 || preview.value(now) > 0.001,
        tick(now) {
          const p = preview.value(now);
          const pop = env.reduceMotion() ? 0 : Math.exp(-(now - lastPop) / 0.18);
          const beat = env.reduceMotion() ? 1 : 0.8 + 0.2 * Math.sin(now * 10);
          const level = THREE.MathUtils.lerp(1.6 * on.value(now), (0.5 + 2.6 * vol.value(now)) * beat * (1 + 0.8 * pop), p);
          if (led) led.emissive.setRGB(0.62, 0.7, 1).multiplyScalar(level);
          tickSelect(now);
        },
      };
      break;
    }
    case 'game_console': {
      // PS5 on the TV stand: the light bar glows soft white when on (any state but off/standby/unavailable).
      const led = ownMaterial(meshesWith(fixture, 'status_led'));
      meshesWith(fixture, 'status_led').forEach((m) => env.bloom(m));
      root.add(hitbox(0.3));
      const on = new Fade(0);
      colorOf = () => C.media;
      view = {
        ...base,
        update(store) {
          const o = consoleOn(primary(store));
          on.set(o ? 1 : 0, o ? 0.5 : 0.3, clock.now, o ? easeOut : easeIn);
        },
        tick(now) {
          if (led) led.emissive.setRGB(0.75, 0.85, 1).multiplyScalar(0.15 + 2.4 * on.value(now));
          tickSelect(now);
        },
      };
      break;
    }
    case 'thermostat': {
      const disp = ownMaterial(meshesWith(fixture, 'thermostat_display'));
      meshesWith(fixture, 'thermostat_display').forEach((m) => env.bloom(m));
      const lbl = valueLabel();
      lbl.obj.position.y = 0.3;
      // The heater area: the wall below and around the thermostat. Faint warm glow on every tab; the
      // shimmer (screen-space, Climate tab only) is drawn by the renderer over this box.
      const n = wallNormal(device, env.layout);
      const warm = lightPool(4.5, 4.5);
      warm.position.copy(n.clone().multiplyScalar(1.4));
      warm.position.y = -y + 0.015;
      const wallGlow = lightPool(3.2, 2.4);
      wallGlow.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), n);
      wallGlow.position.copy(n.clone().multiplyScalar(0.06));
      wallGlow.position.y = -y + 0.9;
      root.add(warm, wallGlow, lbl.obj, hitbox(0.3));
      const heat = new Fade(0);
      let heating = false;
      let previewing = false;
      colorOf = () => (heating ? C.heat : C.idleCool);
      const worldPos = P(...device.position);
      const side = new THREE.Vector3(0, 1, 0).cross(n).normalize();
      const box = new THREE.Box3().setFromPoints([
        worldPos.clone().addScaledVector(side, -1.3).setY(0.05),
        worldPos.clone().addScaledVector(side, 1.3).addScaledVector(n, 1.2).setY(2.4),
      ]);
      view = {
        ...base,
        heat: { level: (now) => heat.value(now), box },
        update(store) {
          const s = primary(store);
          heating = s?.attributes['hvac_action'] === 'heating';
          heat.set(heating ? 1 : 0, previewing ? 0.4 : 1.0);
          previewing = false;
          env.setHeating(heating);
          const cur = s?.attributes['current_temperature'];
          const target = s?.attributes['temperature'];
          lbl.set(s ? `${cur ?? '--'}°${target !== undefined && target !== null ? ` to ${target}°` : ''}${heating ? ' heating' : ''}` : 'Thermostat');
        },
        preview(attrs, store) {
          const s = primary(store);
          if (!attrs) {
            if (!previewing) return;
            previewing = false;
            heat.set(heating ? 1 : 0, PREVIEW_CLEAR_S, clock.now, easeOut);
            return;
          }
          const target = num(attrs['temperature'], NaN);
          if (!Number.isFinite(target)) return;
          previewing = true;
          // Glow (and the Climate shimmer) follow how far the target sits above the room temperature.
          const cur = num(s?.attributes['current_temperature'], target);
          heat.set(THREE.MathUtils.clamp((target - cur + 0.5) / 5, 0, 1), 0.12, clock.now, linear);
        },
        tick(now) {
          const h = heat.value(now);
          if (disp) disp.emissive.setRGB(1, 0.42, 0.12).multiplyScalar(0.4 + 2.2 * h).lerp(new THREE.Color(0.25, 0.35, 0.4), 1 - h);
          warm.visible = wallGlow.visible = h > 0.001;
          const flicker = env.reduceMotion() ? 1 : 0.9 + 0.1 * Math.sin(clock.ambient * 1.3);
          warm.material.color.setRGB(1, 0.38, 0.1).multiplyScalar(0.16 * h * flicker);
          wallGlow.material.color.setRGB(1, 0.42, 0.14).multiplyScalar(0.12 * h * flicker);
          tickSelect(now);
        },
      };
      break;
    }
    case 'air_quality': {
      const led = ownMaterial(meshesWith(fixture, 'status_led'));
      meshesWith(fixture, 'status_led').forEach((m) => env.bloom(m));
      const lbl = valueLabel();
      lbl.obj.position.y = 0.35;
      root.add(lbl.obj, hitbox(0.35));
      const ledColor = new THREE.Color(0.2, 1, 0.5);
      let level: AirLevel = 'unknown';
      colorOf = () => CO_COLORS[level];
      view = {
        ...base,
        update(store) {
          const co = store.get(device.entity_id);
          const ppm = co ? num(co.state, NaN) : NaN;
          level = 'unknown';
          if (Number.isFinite(ppm)) level = ppm >= CO_POOR_PPM ? 'poor' : ppm >= CO_MODERATE_PPM ? 'moderate' : 'good';
          ledColor.copy(level === 'unknown' ? C.grey : CO_COLORS[level]);
          env.setAirQuality(level, ppm);
          lbl.set(Number.isFinite(ppm) ? `CO ${Math.round(ppm)} ppm` : 'Air');
        },
        tick(now) {
          if (led) led.emissive.copy(ledColor).multiplyScalar(3 * (env.reduceMotion() ? 0.9 : 0.75 + 0.25 * Math.sin(clock.ambient * 2)));
          tickSelect(now);
        },
      };
      break;
    }
    case 'temp_sensor': {
      const disp = ownMaterial(meshesWith(fixture, 'thermostat_display'));
      const lbl = valueLabel();
      lbl.obj.position.y = 0.2;
      root.add(lbl.obj, hitbox(0.25));
      if (disp) disp.emissive.setRGB(0.25, 0.35, 0.4);
      colorOf = () => C.sensor;
      view = {
        ...base,
        update(store) {
          const t = primary(store);
          const h = store.get(device.related?.['humidity']);
          const unit = (t?.attributes['unit_of_measurement'] as string | undefined) ?? '°';
          const parts = [];
          if (t) parts.push(`${t.state}${unit}`);
          if (h) parts.push(`${h.state}%`);
          lbl.set(parts.join(' · ') || device.name);
        },
        tick: (now) => tickSelect(now),
      };
      break;
    }
    case 'camera': {
      const led = ownMaterial(meshesWith(fixture, 'status_led'));
      meshesWith(fixture, 'status_led').forEach((m) => env.bloom(m));
      const f = device.facing ?? [0, 1];
      const dir = new THREE.Vector3(f[0], 0, -f[1]).normalize();
      dir.y = -0.75;
      dir.normalize();
      // Security layer: a faint scanning cone.
      const h = 4.2;
      const geo = new THREE.ConeGeometry(Math.tan(0.36) * h, h, 40, 1, true);
      geo.translate(0, -h / 2, 0);
      const mat = coneMaterial();
      const cone = new THREE.Mesh(geo, mat);
      cone.renderOrder = 4;
      const aim = new THREE.Group();
      const baseQ = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir);
      aim.add(cone);
      // Selected: the camera's view frustum (about 110 by 65 degrees), 20% white.
      const frustum = new THREE.Mesh(frustumGeometry(Math.tan((110 * Math.PI) / 360), Math.tan((65 * Math.PI) / 360), 5.5), frustumMaterial());
      frustum.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, -1), dir);
      frustum.renderOrder = 6;
      frustum.visible = false;
      root.add(aim, frustum, hitbox(0.35));
      let available = true;
      const yaw = new THREE.Quaternion();
      const upAxis = new THREE.Vector3(0, 1, 0);
      colorOf = () => C.camera;
      view = {
        ...base,
        update(store) {
          const s = primary(store);
          available = !!s && s.state !== 'unavailable';
        },
        tick(now) {
          const sel = selFade.value(now);
          // The scan sweep and the status LED are decor loops on the ambient clock.
          const at = clock.ambient;
          yaw.setFromAxisAngle(upAxis, env.reduceMotion() ? 0 : Math.sin(at * 0.45) * 0.07);
          aim.quaternion.copy(yaw).multiply(baseQ);
          aim.visible = available && env.security() && sel < 0.5;
          frustum.visible = sel > 0.001;
          (frustum.material as THREE.ShaderMaterial).uniforms.uAmount.value = sel;
          mat.uniforms.uTime.value = env.reduceMotion() ? 0 : at;
          if (led) led.emissive.setRGB(1, 0.08, 0.05).multiplyScalar(available ? 1.2 + 0.8 * Math.sin(at * 1.5) : 0);
          tickSelect(now);
        },
      };
      break;
    }
    case 'motion_sensor':
    case 'contact_sensor': {
      const led = ownMaterial(meshesWith(fixture, 'status_led'));
      meshesWith(fixture, 'status_led').forEach((m) => env.bloom(m));
      // Design 5.3: a ring in #FFD166 at the parking area, 1.2 s, once per detection.
      const n = wallNormal(device, env.layout);
      const mat = rippleMaterial();
      mat.uniforms.uColor.value.copy(C.motion);
      const ring = new THREE.Mesh(new THREE.PlaneGeometry(9, 9), mat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.copy(n.clone().multiplyScalar(3.2));
      ring.position.y = -y + 0.02;
      ring.renderOrder = 3;
      ring.visible = false;
      root.add(ring, hitbox(0.3));
      let since = -1e9;
      let active = false;
      colorOf = () => C.motion;
      view = {
        ...base,
        update(store) {
          const now = primary(store)?.state === 'on';
          if (now && !active) {
            since = clock.now;
            clock.wake(since + 1.2);
          }
          active = now;
        },
        busy: (now) => now - since < 1.2,
        tick(now) {
          const t = (now - since) / 1.2;
          ring.visible = t >= 0 && t < 1;
          mat.uniforms.uPhase.value = t;
          mat.uniforms.uStatic.value = env.reduceMotion() ? 1 : 0;
          if (led) led.emissive.setRGB(1, 0.82, 0.4).multiplyScalar(active ? 2.2 : 0.3);
          tickSelect(now);
        },
      };
      break;
    }
    default: {
      if (!fixture) root.add(new THREE.Mesh(new THREE.SphereGeometry(0.08, 16, 12), new THREE.MeshStandardMaterial({ color: 0xdddddd })));
      root.add(hitbox(0.3));
      view = { ...base, update() {}, tick: (now) => tickSelect(now) };
    }
  }
  root.traverse((o) => (o.userData.deviceId = device.id));
  // Taps pick the hitbox and the fixture itself, never the floor pools, cones or rings around it.
  root.traverse((o) => (o.userData.pick = o.name === 'hitbox'));
  fixture?.traverse((o) => (o.userData.pick = o.name !== 'rim' && o.name !== 'outline'));
  return view;
}

const colorClose = (a: THREE.Color, b: THREE.Color) => Math.abs(a.r - b.r) + Math.abs(a.g - b.g) + Math.abs(a.b - b.b) < 0.03;

/** The strip's average color during a sweep (for its floor light). */
function currentStripColor(u: ReturnType<typeof stripUniforms>, k: number): THREE.Color {
  return u.uColorPrev.value.clone().lerp(u.uColor.value, k);
}

/** Open pyramid from the apex at the origin along -z, with an `along` attribute (0 apex, 1 far). */
function frustumGeometry(tanH: number, tanV: number, len: number): THREE.BufferGeometry {
  const x = tanH * len;
  const y = tanV * len;
  const far = [
    [-x, -y, -len],
    [x, -y, -len],
    [x, y, -len],
    [-x, y, -len],
  ];
  const pos: number[] = [];
  const along: number[] = [];
  for (let i = 0; i < 4; i++) {
    const a = far[i];
    const b = far[(i + 1) % 4];
    pos.push(0, 0, 0, ...a, ...b);
    along.push(0, 1, 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('along', new THREE.Float32BufferAttribute(along, 1));
  g.computeVertexNormals();
  return g;
}
