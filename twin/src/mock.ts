// Browser-only dev harness: fake Home Assistant states and a control panel.
// Not used inside the iOS app (isNative() is true there).
import * as THREE from 'three';
import type { Device, HAState } from './types';
import type { StateStore } from './state';
import type { CameraPreset, Outbound } from './bridge';
import { SCENARIOS, type Scenario } from './scenarios';

const st = (entity_id: string, state: string, attributes: Record<string, unknown> = {}): HAState => ({
  entity_id,
  state,
  attributes,
  last_changed: new Date().toISOString(),
});

export interface MockHooks {
  scenario(name: Scenario): void;
  camera(preset: CameraPreset): void;
  mood(color: THREE.Color): void;
  select(deviceId: string | null): void;
}

const MOODS: [string, number][] = [
  ['Mood: sunset', 0xff7a3a],
  ['Mood: ocean', 0x2a8cff],
  ['Mood: neon', 0xd42bff],
];

export function startMock(store: StateStore, devices: Device[], hooks: MockHooks): void {
  const byKind = (k: Device['kind']) => devices.filter((d) => d.kind === k);
  const patch = (entity: string, state: string, attrs: Record<string, unknown> = {}) => {
    const prev = store.get(entity);
    store.set(st(entity, state, { ...(prev?.attributes ?? {}), ...attrs }));
  };
  const toggle = (d: Device) => {
    const s = store.get(d.entity_id);
    if (!s) return;
    if (d.kind === 'garage_door') return toggleGarage(d);
    if (d.kind === 'motion_sensor' || d.kind === 'contact_sensor') return patch(d.entity_id, s.state === 'on' ? 'off' : 'on');
    patch(d.entity_id, s.state === 'off' ? 'on' : 'off');
  };
  // Mimic HA: 'opening' with a rising current_position, then 'open'.
  const timers: number[] = [];
  const toggleGarage = (d: Device) => {
    timers.splice(0).forEach(clearInterval);
    const s = store.get(d.entity_id);
    const opening = s?.state === 'closed' || s?.state === 'closing';
    let pos = Number(s?.attributes['current_position'] ?? (opening ? 0 : 100));
    patch(d.entity_id, opening ? 'opening' : 'closing', { current_position: pos });
    const id = window.setInterval(() => {
      pos = Math.max(0, Math.min(100, pos + (opening ? 5 : -5)));
      const done = pos === 0 || pos === 100;
      patch(d.entity_id, done ? (opening ? 'open' : 'closed') : opening ? 'opening' : 'closing', { current_position: pos });
      if (done) clearInterval(id);
    }, 250);
    timers.push(id);
  };

  const panel = document.createElement('div');
  panel.className = 'mock-panel';
  const row = () => {
    const r = document.createElement('div');
    r.className = 'row';
    panel.appendChild(r);
    return r;
  };
  const button = (parent: HTMLElement, text: string, fn: () => void) => {
    const b = document.createElement('button');
    b.textContent = text;
    b.onclick = fn;
    parent.appendChild(b);
  };

  const states = row();
  for (const s of SCENARIOS) button(states, s.replace('_', ' '), () => hooks.scenario(s));

  const toggles = row();
  button(toggles, 'Garage', () => byKind('garage_door').forEach(toggleGarage));
  button(toggles, 'Lights', () => [...byKind('light'), ...byKind('light_strip')].forEach(toggle));
  const effects = ['None', 'Rainbow', 'Pulse', 'Chase'];
  let effectIdx = 0;
  button(toggles, 'Strip effect', () => {
    effectIdx = (effectIdx + 1) % effects.length;
    byKind('light_strip').forEach((d) => patch(d.entity_id, 'on', { effect: effects[effectIdx] }));
  });
  const colors = [
    { color_temp_kelvin: 2700 },
    { rgb_color: [255, 60, 160] },
    { rgb_color: [40, 140, 255] },
    { color_temp_kelvin: 5000 },
  ];
  let colorIdx = 0;
  button(toggles, 'Light color', () => {
    colorIdx = (colorIdx + 1) % colors.length;
    byKind('light').forEach((d) => {
      const c = colors[colorIdx];
      patch(d.entity_id, 'on', { brightness: 200, rgb_color: undefined, color_temp_kelvin: undefined, ...c });
    });
  });
  button(toggles, 'TV', () => [...byKind('tv'), ...byKind('soundbar')].forEach(toggle));
  button(toggles, 'Heat', () =>
    byKind('thermostat').forEach((d) => {
      const heating = store.get(d.entity_id)?.attributes['hvac_action'] === 'heating';
      patch(d.entity_id, 'heat', { hvac_action: heating ? 'idle' : 'heating' });
    }),
  );
  const coSteps = ['0', '12', '45'];
  let coIdx = 0;
  button(toggles, 'CO level', () => {
    coIdx = (coIdx + 1) % coSteps.length;
    byKind('air_quality').forEach((d) => patch(d.entity_id, coSteps[coIdx]));
  });
  button(toggles, 'Motion', () => byKind('motion_sensor').forEach(toggle));

  const cams = row();
  for (const p of ['overview', 'man_cave', 'garage', 'parking'] as CameraPreset[]) button(cams, p.replace('_', ' '), () => hooks.camera(p));
  for (const [label, hex] of MOODS) button(cams, label, () => hooks.mood(new THREE.Color(hex)));
  let selIdx = -1;
  button(cams, 'Fly to next', () => {
    selIdx = (selIdx + 1) % devices.length;
    hooks.select(devices[selIdx].id);
  });
  document.body.appendChild(panel);

  // Tapping a device in the browser toggles it, standing in for the app's control card.
  window.addEventListener('homedt:out', (e) => {
    const msg = (e as CustomEvent<Outbound>).detail;
    if (msg.type === 'tap') {
      const d = devices.find((x) => x.id === msg.deviceId);
      if (d) toggle(d);
    } else if (msg.type !== 'anchors') {
      console.debug('[twin -> app]', msg);
    }
  });
}
