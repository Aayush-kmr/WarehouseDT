import * as THREE from 'three';
import { CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import type { Device, HAState } from '../types';
import { isOn, num, type StateStore } from '../state';
import { P, yawFor } from './coords';

export type AirLevel = 'good' | 'moderate' | 'poor' | 'unknown';

/** Scene-wide effects a device can drive. */
export interface Env {
  setGarageTarget(fraction: number): void;
  setHeating(on: boolean): void;
  setAirQuality(level: AirLevel): void;
}

export interface DeviceView {
  device: Device;
  root: THREE.Object3D;
  /** Entity IDs this view reads (primary first). */
  entities: string[];
  update(store: StateStore): void;
  tick?(dt: number, time: number): void;
}

// --- Thresholds (tune once real sensor ranges are known) ---------------------
// CO in ppm: Kidde alarms escalate from ~30 ppm; 9 ppm is the EPA 8-hour indoor limit.
const CO_MODERATE_PPM = 9;
const CO_POOR_PPM = 30;

const DEFAULT_LIGHT = new THREE.Color(0xffd6a0);

export function lightColor(s: HAState | undefined): THREE.Color {
  const a = s?.attributes ?? {};
  const rgb = a['rgb_color'];
  if (Array.isArray(rgb) && rgb.length >= 3) {
    return new THREE.Color(num(rgb[0]) / 255, num(rgb[1]) / 255, num(rgb[2]) / 255);
  }
  const hs = a['hs_color'];
  if (Array.isArray(hs) && hs.length >= 2) {
    return new THREE.Color().setHSL(num(hs[0]) / 360, num(hs[1]) / 100, 0.5);
  }
  const kelvin = num(a['color_temp_kelvin'], 0);
  if (kelvin > 0) return kelvinToColor(kelvin);
  return DEFAULT_LIGHT.clone();
}

function kelvinToColor(k: number): THREE.Color {
  // Rough blend between warm (2200K) and cool (6500K) white.
  const t = THREE.MathUtils.clamp((k - 2200) / (6500 - 2200), 0, 1);
  return new THREE.Color(0xffb36b).lerp(new THREE.Color(0xdfe9ff), t);
}

const brightness = (s: HAState | undefined): number =>
  isOn(s) ? THREE.MathUtils.clamp(num(s?.attributes['brightness'], 255) / 255, 0.05, 1) : 0;

function tag(obj: THREE.Object3D, deviceId: string) {
  obj.traverse((o) => (o.userData.deviceId = deviceId));
}

function valueLabel(): { obj: CSS2DObject; set(text: string): void } {
  const el = document.createElement('div');
  el.className = 'value-label';
  const obj = new CSS2DObject(el);
  return { obj, set: (t) => (el.textContent = t) };
}

const hitbox = (size: number) =>
  new THREE.Mesh(new THREE.SphereGeometry(size, 8, 8), new THREE.MeshBasicMaterial({ visible: false }));

export function createDeviceView(device: Device, env: Env): DeviceView {
  const root = new THREE.Group();
  root.name = device.id;
  root.position.copy(P(...device.position));
  if (device.facing) root.rotation.y = yawFor(device.facing);
  const entities = [device.entity_id, ...Object.values(device.related ?? {})];
  const primary = (store: StateStore) => store.get(device.entity_id);

  let view: DeviceView;
  switch (device.kind) {
    case 'light':
    case 'switch': {
      const bulbMat = new THREE.MeshStandardMaterial({ color: 0x222222, emissive: 0x000000 });
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.14, 16, 16), bulbMat);
      const light = new THREE.PointLight(0xffffff, 0, 14, 1.6);
      light.castShadow = false;
      root.add(bulb, light, hitbox(0.4));
      view = {
        device, root, entities,
        update(store) {
          const s = primary(store);
          const b = brightness(s);
          const c = lightColor(s);
          bulbMat.emissive.copy(c).multiplyScalar(b);
          light.color.copy(c);
          light.intensity = b * 18;
        },
      };
      break;
    }
    case 'light_strip': {
      const len = device.length ?? 1.5;
      const geo = device.axis === 'x' ? new THREE.BoxGeometry(len, 0.03, 0.03) : new THREE.BoxGeometry(0.03, 0.03, len);
      const stripMat = new THREE.MeshStandardMaterial({ color: 0x111111, emissive: 0x000000 });
      const strip = new THREE.Mesh(geo, stripMat);
      const light = new THREE.PointLight(0xffffff, 0, 6, 1.4);
      root.rotation.y = 0; // strips follow their axis, not facing
      root.add(strip, light, hitbox(0.35));
      let effectPhase = 0;
      let effectOn = false;
      let base = new THREE.Color();
      let level = 0;
      view = {
        device, root, entities,
        update(store) {
          const s = primary(store);
          level = brightness(s);
          base = lightColor(s);
          const effect = s?.attributes['effect'];
          effectOn = isOn(s) && typeof effect === 'string' && effect !== '' && effect.toLowerCase() !== 'none';
          stripMat.emissive.copy(base).multiplyScalar(level * 1.6);
          light.color.copy(base);
          light.intensity = level * 10;
        },
        tick(dt) {
          if (!effectOn) return;
          effectPhase = (effectPhase + dt * 0.15) % 1;
          const c = new THREE.Color().setHSL(effectPhase, 0.9, 0.55);
          stripMat.emissive.copy(c).multiplyScalar(level * 1.6);
          light.color.copy(c);
        },
      };
      break;
    }
    case 'garage_door': {
      root.add(hitbox(0.6));
      view = {
        device, root, entities,
        update(store) {
          const s = primary(store);
          const pos = s?.attributes['current_position'];
          if (typeof pos === 'number') return env.setGarageTarget(pos / 100);
          if (!s) return;
          if (s.state === 'open' || s.state === 'opening') env.setGarageTarget(1);
          else if (s.state === 'closed' || s.state === 'closing') env.setGarageTarget(0);
        },
      };
      break;
    }
    case 'tv': {
      const frame = new THREE.Mesh(new THREE.BoxGeometry(1.65, 0.95, 0.06), new THREE.MeshStandardMaterial({ color: 0x0b0b0e }));
      const screenMat = new THREE.MeshStandardMaterial({ color: 0x050507, emissive: 0x000000 });
      const screen = new THREE.Mesh(new THREE.PlaneGeometry(1.58, 0.88), screenMat);
      screen.position.z = 0.032;
      const glow = new THREE.PointLight(0x9fb7ff, 0, 5, 1.5);
      glow.position.z = 0.6;
      root.add(frame, screen, glow);
      // TV faces along local +z after the facing yaw. Its long side must run across that direction.
      view = {
        device, root, entities,
        update(store) {
          const on = isOn(primary(store));
          screenMat.emissive.set(on ? 0xcfd9ff : 0x000000);
          screenMat.emissiveIntensity = on ? 0.9 : 0;
          glow.intensity = on ? 6 : 0;
        },
      };
      break;
    }
    case 'soundbar': {
      const barMat = new THREE.MeshStandardMaterial({ color: 0x141418, emissive: 0x000000 });
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.08, 0.1), barMat);
      root.add(bar, hitbox(0.3));
      let on = false;
      let volume = 0.3;
      view = {
        device, root, entities,
        update(store) {
          const s = primary(store);
          on = isOn(s);
          volume = num(s?.attributes['volume_level'], 0.3);
          if (!on) {
            bar.scale.setScalar(1);
            barMat.emissive.set(0x000000);
          }
        },
        tick(_dt, time) {
          if (!on) return;
          const pulse = 1 + Math.abs(Math.sin(time * 6)) * 0.08 * (0.3 + volume);
          bar.scale.set(1, pulse, pulse);
          barMat.emissive.setRGB(0.15 * volume, 0.1 * volume, 0.35 * volume);
        },
      };
      break;
    }
    case 'thermostat': {
      const bodyMat = new THREE.MeshStandardMaterial({ color: 0x202024, emissive: 0x000000 });
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.14, 0.14), bodyMat);
      const lbl = valueLabel();
      lbl.obj.position.y = 0.3;
      root.add(body, lbl.obj, hitbox(0.3));
      view = {
        device, root, entities,
        update(store) {
          const s = primary(store);
          const heating = s?.attributes['hvac_action'] === 'heating';
          bodyMat.emissive.set(heating ? 0xff6a1f : 0x000000);
          env.setHeating(heating);
          const cur = s?.attributes['current_temperature'];
          const target = s?.attributes['temperature'];
          const unit = '°';
          lbl.set(
            s ? `${cur ?? '--'}${unit}${target !== undefined && target !== null ? ` → ${target}${unit}` : ''}${heating ? ' heating' : ''}` : 'Thermostat',
          );
        },
      };
      break;
    }
    case 'air_quality': {
      const ringMat = new THREE.MeshBasicMaterial({ color: 0x3ecf8e });
      const dot = new THREE.Mesh(new THREE.SphereGeometry(0.1, 16, 16), ringMat);
      const lbl = valueLabel();
      lbl.obj.position.y = 0.35;
      root.add(dot, lbl.obj, hitbox(0.35));
      view = {
        device, root, entities,
        update(store) {
          const co = store.get(device.entity_id);
          const ppm = co ? num(co.state, NaN) : NaN;
          let level: AirLevel = 'unknown';
          if (Number.isFinite(ppm)) level = ppm >= CO_POOR_PPM ? 'poor' : ppm >= CO_MODERATE_PPM ? 'moderate' : 'good';
          ringMat.color.set(level === 'poor' ? 0xff4d4d : level === 'moderate' ? 0xffb020 : level === 'good' ? 0x3ecf8e : 0x777777);
          env.setAirQuality(level);
          lbl.set(Number.isFinite(ppm) ? `CO ${Math.round(ppm)} ppm` : 'Air');
        },
      };
      break;
    }
    case 'temp_sensor': {
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.07, 0.03), new THREE.MeshStandardMaterial({ color: 0xe8e8ee }));
      const lbl = valueLabel();
      lbl.obj.position.y = 0.2;
      root.add(body, lbl.obj, hitbox(0.25));
      view = {
        device, root, entities,
        update(store) {
          const t = primary(store);
          const h = store.get(device.related?.['humidity']);
          const unit = (t?.attributes['unit_of_measurement'] as string | undefined) ?? '°';
          const parts = [];
          if (t) parts.push(`${t.state}${unit}`);
          if (h) parts.push(`${h.state}%`);
          lbl.set(parts.join(' · ') || device.name);
        },
      };
      break;
    }
    case 'camera': {
      const cam = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.1, 0.16), new THREE.MeshStandardMaterial({ color: 0xf2f2f5 }));
      const cone = new THREE.Mesh(
        new THREE.ConeGeometry(1.3, 4, 24, 1, true),
        new THREE.MeshBasicMaterial({ color: 0x6aa8ff, transparent: true, opacity: 0.05, side: THREE.DoubleSide, depthWrite: false }),
      );
      cone.rotation.x = -Math.PI / 2 + 0.45; // apex at the camera, opening forward (+z) and down
      cone.position.set(0, -0.86, 1.8);
      root.add(cam, cone, hitbox(0.35));
      view = {
        device, root, entities,
        update(store) {
          const s = primary(store);
          cone.visible = !!s && s.state !== 'unavailable';
        },
      };
      break;
    }
    case 'motion_sensor':
    case 'contact_sensor': {
      const dot = new THREE.Mesh(new THREE.SphereGeometry(0.07, 12, 12), new THREE.MeshStandardMaterial({ color: 0xf0f0f4 }));
      const ringMat = new THREE.MeshBasicMaterial({ color: 0x7c5cff, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false });
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.3, 0.38, 48), ringMat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = -device.position[1] + 0.03; // ripple on the floor under the sensor
      root.add(dot, ring, hitbox(0.3));
      let active = false;
      let phase = 0;
      view = {
        device, root, entities,
        update(store) {
          active = primary(store)?.state === 'on';
          if (!active) ringMat.opacity = 0;
        },
        tick(dt) {
          if (!active) return;
          phase = (phase + dt * 0.8) % 1;
          ring.scale.setScalar(1 + phase * 6);
          ringMat.opacity = 0.6 * (1 - phase);
        },
      };
      break;
    }
    default: {
      root.add(new THREE.Mesh(new THREE.SphereGeometry(0.1), new THREE.MeshStandardMaterial({ color: 0x888888 })), hitbox(0.3));
      view = { device, root, entities, update() {} };
    }
  }
  tag(root, device.id);
  return view;
}
