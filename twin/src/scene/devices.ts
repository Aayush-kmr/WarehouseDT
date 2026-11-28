import * as THREE from 'three';
import { CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import type { Device, HAState, Layout } from '../types';
import { isOn, num, type StateStore } from '../state';
import { clock, ColorFade, Fade } from '../clock';
import { P } from './coords';
import {
  coneMaterial,
  lightPool,
  rimMaterial,
  rippleMaterial,
  shimmerMaterial,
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
  setGarage(target: number, state: string): void;
  setHeating(on: boolean): void;
  setAirQuality(level: AirLevel, ppm: number): void;
  /** Real-time light from the shared budget (max 6, max 2 with shadows); undefined when spent. */
  allocLight<T extends THREE.Light>(make: () => T, wantsShadow: boolean): T | undefined;
  bloom(obj: THREE.Object3D): void;
  security(): boolean;
}

export interface DeviceView {
  device: Device;
  root: THREE.Object3D;
  /** Entity IDs this view reads (primary first). */
  entities: string[];
  update(store: StateStore): void;
  tick(now: number, dt: number): void;
  setSelected(on: boolean): void;
  /** Mood wave: shift to this color once `at` is reached (lights only). */
  mood?(color: THREE.Color, at: number): void;
}

// --- Thresholds (tune once real sensor ranges are known) ---------------------
// CO in ppm: Kidde alarms escalate from ~30 ppm; 9 ppm is the EPA 8-hour indoor limit.
export const CO_MODERATE_PPM = 9;
export const CO_POOR_PPM = 30;
const LIGHT_FADE_S = 0.6;

const DEFAULT_LIGHT = new THREE.Color(0xffd6a0);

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
  return DEFAULT_LIGHT.clone();
}

function kelvinToColor(k: number): THREE.Color {
  const t = THREE.MathUtils.clamp((k - 2200) / (6500 - 2200), 0, 1);
  return new THREE.Color(0xffa95c).lerp(new THREE.Color(0xe4ecff), t);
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
  if (fixture) root.attach(fixture);
  root.position.copy(P(...device.position));
  const y = device.position[1];
  const entities = [device.entity_id, ...Object.values(device.related ?? {})];
  const primary = (store: StateStore) => store.get(device.entity_id);

  // Selection: rim overlays on the fixture meshes plus a soft ring on the floor.
  const rimMat = rimMaterial();
  const sources: THREE.Mesh[] = [];
  fixture?.traverse((o) => (o as THREE.Mesh).isMesh && o.name !== 'rim' && sources.push(o as THREE.Mesh));
  const rims = sources.map((src) => {
    const r = new THREE.Mesh(src.geometry, rimMat);
    r.name = 'rim';
    r.visible = false;
    r.renderOrder = 5;
    src.add(r);
    return r;
  });
  const selRing = lightPool(1.4, 1.4);
  selRing.position.y = -y + 0.014;
  selRing.visible = false;
  root.add(selRing);
  const selFade = new Fade(0);

  const base: Pick<DeviceView, 'device' | 'root' | 'entities' | 'setSelected'> = {
    device,
    root,
    entities,
    setSelected(on) {
      selFade.set(on ? 1 : 0, 0.3);
    },
  };
  const tickSelect = (now: number) => {
    const s = selFade.value(now);
    const on = s > 0.001;
    for (const r of rims) r.visible = on;
    selRing.visible = on;
    rimMat.uniforms.uAmount.value = s * (0.8 + 0.2 * Math.sin(now * 3));
    selRing.material.color.setRGB(0.35, 0.45, 0.7).multiplyScalar(s);
  };

  let view: DeviceView;
  switch (device.kind) {
    case 'light':
    case 'switch': {
      const lens = ownMaterial(meshesWith(fixture, 'fixture_lens'));
      meshesWith(fixture, 'fixture_lens').forEach((m) => env.bloom(m));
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
      root.add(pool);
      if (!fixture) {
        const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.12, 16, 12), new THREE.MeshStandardMaterial({ color: 0x222222 }));
        root.add(bulb);
      }
      root.add(hitbox(0.5));
      const fade = new ColorFade();
      let level = 0;
      let moodAt = Infinity;
      const moodColor = new THREE.Color();
      view = {
        ...base,
        update(store) {
          const s = primary(store);
          level = brightness(s);
          moodAt = Infinity;
          fade.set(lightColor(s).multiplyScalar(level), LIGHT_FADE_S);
        },
        mood(color, at) {
          moodColor.copy(color);
          moodAt = at;
        },
        tick(now) {
          if (now >= moodAt) {
            fade.set(moodColor.clone().multiplyScalar(Math.max(level, 0.6)), LIGHT_FADE_S, moodAt);
            moodAt = Infinity;
          }
          const c = fade.value(now);
          if (lens) {
            lens.emissive.copy(c);
            lens.emissiveIntensity = 7;
          }
          if (spot) {
            spot.color.copy(c);
            // Lights stay in the scene at intensity 0: toggling visibility would recompile shaders.
            spot.intensity = isManCave ? 90 : 230;
          }
          pool.visible = c.r + c.g + c.b > 0.002;
          pool.material.color.copy(c).multiplyScalar(spot ? 0.22 : 0.5);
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
      const color = new ColorFade();
      const lvl = new Fade(0);
      const tmp = new THREE.Color();
      let mode = 0;
      let moodAt = Infinity;
      const moodColor = new THREE.Color();
      view = {
        ...base,
        update(store) {
          const s = primary(store);
          mode = isOn(s) ? stripMode(s?.attributes['effect']) : 0;
          moodAt = Infinity;
          color.set(lightColor(s), LIGHT_FADE_S);
          lvl.set(brightness(s), LIGHT_FADE_S);
        },
        mood(c, at) {
          moodColor.copy(c);
          moodAt = at;
        },
        tick(now) {
          if (now >= moodAt) {
            color.set(moodColor, LIGHT_FADE_S, moodAt);
            mode = 0;
            if (lvl.target < 0.5) lvl.set(0.7, LIGHT_FADE_S, moodAt);
            moodAt = Infinity;
          }
          u.uTime.value = now;
          u.uMode.value = mode;
          u.uColor.value.copy(color.value(now));
          u.uLevel.value = lvl.value(now);
          pool.visible = u.uLevel.value > 0.001;
          if (glow) {
            if (mode === 1) tmp.setHSL((((0.45 - now * 0.22) % 1) + 1) % 1, 0.85, 0.5);
            else tmp.copy(u.uColor.value);
            glow.color.copy(tmp);
            glow.intensity = u.uLevel.value * (mode === 2 ? 0.6 + 0.4 * Math.sin(now * 2.6) : 1) * 3.5;
          }
          tickSelect(now);
        },
      };
      break;
    }
    case 'garage_door': {
      root.add(hitbox(1.2));
      let lastState = '';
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
          env.setGarage(target, s.state !== lastState ? s.state : '');
          lastState = s.state;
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
      view = {
        ...base,
        update(store) {
          on.set(isOn(primary(store)) ? 1 : 0, 0.8);
        },
        tick(now) {
          const k = on.value(now);
          mat.uniforms.uTime.value = now;
          mat.uniforms.uOn.value = k;
          tvColorAt(now, tmp);
          if (area) {
            area.color.copy(tmp);
            area.intensity = k * 6;
          }
          pool.visible = k > 0.001;
          pool.material.color.copy(tmp).multiplyScalar(k * 0.22);
          tickSelect(now);
        },
      };
      break;
    }
    case 'soundbar': {
      const led = ownMaterial(meshesWith(fixture, 'status_led'));
      meshesWith(fixture, 'status_led').forEach((m) => env.bloom(m));
      const facing = new THREE.Vector3(device.facing?.[0] ?? 1, 0, -(device.facing?.[1] ?? 0)).normalize();
      const pool = lightPool(1.6, 1.6);
      pool.position.copy(facing.clone().multiplyScalar(0.7));
      pool.position.y = -y + 0.016;
      root.add(pool, hitbox(0.35));
      let on = false;
      let volume = 0.3;
      view = {
        ...base,
        update(store) {
          const s = primary(store);
          on = isOn(s);
          volume = THREE.MathUtils.clamp(num(s?.attributes['volume_level'], 0.3), 0, 1);
        },
        tick(now) {
          const beat = on ? Math.pow(0.5 + 0.5 * Math.sin(now * Math.PI * 2 * 1.9), 4) * (0.3 + volume) : 0;
          if (led) {
            led.emissive.setRGB(0.55, 0.7, 1).multiplyScalar(on ? 0.6 + 2.5 * beat : 0);
          }
          pool.visible = on;
          pool.material.color.setRGB(0.35, 0.45, 1).multiplyScalar(0.05 + 0.12 * beat);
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
      // Heat shimmer: vertical sheets in front of the wall near the floor, plus a warm pool.
      const n = wallNormal(device, env.layout);
      const shimmer = shimmerMaterial();
      const sheets = new THREE.Group();
      for (let i = 0; i < 3; i++) {
        const s = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 2.0), shimmer);
        s.position.copy(n.clone().multiplyScalar(0.5 + i * 0.45));
        s.position.y = -y + 1.0;
        s.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), n);
        s.renderOrder = 3;
        sheets.add(s);
      }
      const warm = lightPool(4.5, 4.5);
      warm.position.copy(n.clone().multiplyScalar(1.4));
      warm.position.y = -y + 0.015;
      root.add(sheets, warm, lbl.obj, hitbox(0.3));
      const heat = new Fade(0);
      view = {
        ...base,
        update(store) {
          const s = primary(store);
          const heating = s?.attributes['hvac_action'] === 'heating';
          heat.set(heating ? 1 : 0, 1.0);
          env.setHeating(heating);
          const cur = s?.attributes['current_temperature'];
          const target = s?.attributes['temperature'];
          lbl.set(s ? `${cur ?? '--'}°${target !== undefined && target !== null ? ` to ${target}°` : ''}${heating ? ' heating' : ''}` : 'Thermostat');
        },
        tick(now) {
          const h = heat.value(now);
          if (disp) disp.emissive.setRGB(1, 0.42, 0.12).multiplyScalar(0.4 + 2.2 * h).lerp(new THREE.Color(0.25, 0.35, 0.4), 1 - h);
          sheets.visible = warm.visible = h > 0.001;
          shimmer.uniforms.uTime.value = now;
          shimmer.uniforms.uAmount.value = h;
          warm.material.color.setRGB(1, 0.38, 0.1).multiplyScalar(0.16 * h * (0.9 + 0.1 * Math.sin(now * 1.3)));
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
      view = {
        ...base,
        update(store) {
          const co = store.get(device.entity_id);
          const ppm = co ? num(co.state, NaN) : NaN;
          let level: AirLevel = 'unknown';
          if (Number.isFinite(ppm)) level = ppm >= CO_POOR_PPM ? 'poor' : ppm >= CO_MODERATE_PPM ? 'moderate' : 'good';
          ledColor.set(level === 'poor' ? 0xff2a1a : level === 'moderate' ? 0xffa010 : level === 'good' ? 0x30e080 : 0x777777);
          env.setAirQuality(level, ppm);
          lbl.set(Number.isFinite(ppm) ? `CO ${Math.round(ppm)} ppm` : 'Air');
        },
        tick(now) {
          if (led) led.emissive.copy(ledColor).multiplyScalar(3 * (0.75 + 0.25 * Math.sin(now * 2)));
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
      const h = 4.2;
      const geo = new THREE.ConeGeometry(Math.tan(0.36) * h, h, 40, 1, true);
      geo.translate(0, -h / 2, 0);
      const mat = coneMaterial();
      const cone = new THREE.Mesh(geo, mat);
      cone.renderOrder = 4;
      const aim = new THREE.Group();
      const baseQ = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir);
      aim.add(cone);
      root.add(aim, hitbox(0.35));
      let available = true;
      const yaw = new THREE.Quaternion();
      const upAxis = new THREE.Vector3(0, 1, 0);
      view = {
        ...base,
        update(store) {
          const s = primary(store);
          available = !!s && s.state !== 'unavailable';
        },
        tick(now) {
          yaw.setFromAxisAngle(upAxis, Math.sin(now * 0.45) * 0.07);
          aim.quaternion.copy(yaw).multiply(baseQ);
          aim.visible = available && env.security();
          mat.uniforms.uTime.value = now;
          if (led) led.emissive.setRGB(1, 0.08, 0.05).multiplyScalar(available ? 1.2 + 0.8 * Math.sin(now * 1.5) : 0);
          tickSelect(now);
        },
      };
      break;
    }
    case 'motion_sensor':
    case 'contact_sensor': {
      const led = ownMaterial(meshesWith(fixture, 'status_led'));
      meshesWith(fixture, 'status_led').forEach((m) => env.bloom(m));
      const n = wallNormal(device, env.layout);
      const mat = rippleMaterial();
      const ring = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 3.6), mat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.copy(n.clone().multiplyScalar(0.9));
      ring.position.y = -y + 0.02;
      ring.renderOrder = 3;
      root.add(ring, hitbox(0.3));
      const on = new Fade(0);
      let since = 0;
      view = {
        ...base,
        update(store) {
          const active = primary(store)?.state === 'on';
          if (active && on.target === 0) since = clock.now;
          on.set(active ? 1 : 0, 0.4);
        },
        tick(now) {
          const k = on.value(now);
          ring.visible = k > 0.001 && (env.security() || device.kind === 'motion_sensor');
          mat.uniforms.uPhase.value = ((now - since) / 1.5) % 1;
          mat.uniforms.uOn.value = k;
          if (led) led.emissive.setRGB(0.4, 0.3, 1).multiplyScalar(0.3 + 2.5 * k);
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
  return view;
}
