// Browser-only dev harness: fake Home Assistant states and a control panel that drives the twin through
// the same bridge messages the app sends. Not used inside the iOS app (isNative() is true there).
import * as THREE from 'three';
import type { Device, HAState } from './types';
import type { StateStore } from './state';
import { CAMERA_PRESETS, TABS, type Inbound, type Outbound } from './bridge';
import { SCENARIOS, type Scenario } from './scenarios';

const st = (entity_id: string, state: string, attributes: Record<string, unknown> = {}): HAState => ({
  entity_id,
  state,
  attributes,
  last_changed: new Date().toISOString(),
});

export interface MockHooks {
  scenario(name: Scenario): void;
  send(msg: Inbound): void;
  select(deviceId: string | null): void;
}

/** Mood colors (design 1.1). The second color is the other light that drifts in the Moods tab. */
export const MOODS: Record<string, [string, string]> = {
  party: ['#FF3DA6', '#7A5CFF'],
  movie: ['#4A5BFF', '#7A5CFF'],
  focus: ['#9FD4FF', '#D6E6FF'],
  night: ['#FF8A3D', '#FFC37A'],
  away: ['#8A93A8', '#6FA8FF'],
};

/** The palette for a mood name; unknown names use the message color and a hue-shifted partner. */
export function moodPalette(name: string, color: THREE.Color): [THREE.Color, THREE.Color] {
  const p = MOODS[name.trim().toLowerCase()];
  if (p) return [new THREE.Color(p[0]), new THREE.Color(p[1])];
  const hsl = color.getHSL({ h: 0, s: 0, l: 0 });
  return [color.clone(), new THREE.Color().setHSL((hsl.h + 0.08) % 1, hsl.s, hsl.l)];
}

/** Sheet detents on a 402 x 874 phone (design 2.2): insets [top, bottom]. */
export const INSETS: Record<string, [number, number]> = { none: [0, 0], peek: [62, 266], half: [62, 539], full: [62, 768] };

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
  // Mimic HA: 'opening' with a rising current_position once a second, then 'open'.
  const timers: number[] = [];
  const toggleGarage = (d: Device) => {
    timers.splice(0).forEach(clearInterval);
    const s = store.get(d.entity_id);
    const opening = s?.state === 'closed' || s?.state === 'closing';
    let pos = Number(s?.attributes['current_position'] ?? (opening ? 0 : 100));
    patch(d.entity_id, opening ? 'opening' : 'closing', { current_position: pos });
    const id = window.setInterval(() => {
      pos = Math.max(0, Math.min(100, pos + (opening ? 20 : -20)));
      const done = pos === 0 || pos === 100;
      patch(d.entity_id, done ? (opening ? 'open' : 'closed') : opening ? 'opening' : 'closing', { current_position: pos });
      if (done) clearInterval(id);
    }, 1000);
    timers.push(id);
  };

  const panel = document.createElement('div');
  panel.className = 'mock-panel';
  const row = (label: string) => {
    const r = document.createElement('div');
    r.className = 'row';
    const l = document.createElement('span');
    l.textContent = label;
    r.appendChild(l);
    panel.appendChild(r);
    return r;
  };
  const button = (parent: HTMLElement, text: string, fn: (b: HTMLButtonElement) => void) => {
    const b = document.createElement('button');
    b.textContent = text;
    b.onclick = () => fn(b);
    parent.appendChild(b);
    return b;
  };

  const states = row('State');
  for (const s of SCENARIOS) button(states, s.replace('_', ' '), () => hooks.scenario(s));

  const toggles = row('Devices');
  button(toggles, 'Garage', () => byKind('garage_door').forEach(toggleGarage));
  button(toggles, 'Lights', () => [...byKind('light'), ...byKind('light_strip')].forEach(toggle));
  const effects = ['None', 'Rainbow', 'Pulse', 'Chase'];
  let effectIdx = 0;
  button(toggles, 'Strip effect', () => {
    effectIdx = (effectIdx + 1) % effects.length;
    byKind('light_strip').forEach((d) => patch(d.entity_id, 'on', { effect: effects[effectIdx] }));
  });
  const stripColors = [[255, 60, 160], [60, 140, 255], [255, 170, 60], [150, 70, 255]];
  let stripIdx = 0;
  button(toggles, 'Strip color', () => {
    stripIdx = (stripIdx + 1) % stripColors.length;
    byKind('light_strip').forEach((d) => patch(d.entity_id, 'on', { rgb_color: stripColors[stripIdx], effect: 'None' }));
  });
  const colors = [{ color_temp_kelvin: 2700 }, { rgb_color: [255, 60, 160] }, { rgb_color: [40, 140, 255] }, { color_temp_kelvin: 5000 }];
  let colorIdx = 0;
  button(toggles, 'Light color', () => {
    colorIdx = (colorIdx + 1) % colors.length;
    byKind('light').forEach((d) => patch(d.entity_id, 'on', { brightness: 200, rgb_color: undefined, color_temp_kelvin: undefined, ...colors[colorIdx] }));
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

  const tabs = row('Tab');
  for (const t of TABS) button(tabs, t, () => hooks.send({ type: 'tab', tab: t }));

  const sheet = row('Sheet');
  for (const [name, [top, bottom]] of Object.entries(INSETS)) {
    button(sheet, name, () => hooks.send({ type: 'viewport', insetTop: top, insetBottom: bottom }));
  }
  let reduce = false;
  button(sheet, 'Reduce motion: off', (b) => {
    reduce = !reduce;
    b.textContent = `Reduce motion: ${reduce ? 'on' : 'off'}`;
    hooks.send({ type: 'prefs', reduceMotion: reduce });
  });
  let online = true;
  button(sheet, 'Online', (b) => {
    online = !online;
    b.textContent = online ? 'Online' : 'Offline';
    hooks.send({ type: 'status', online });
  });

  const cams = row('Camera');
  for (const p of CAMERA_PRESETS) button(cams, p.replace('_', ' '), () => hooks.send({ type: 'camera', preset: p }));
  let selIdx = -1;
  button(cams, 'Select next', () => {
    selIdx = (selIdx + 1) % devices.length;
    hooks.select(devices[selIdx].id);
  });
  button(cams, 'Clear', () => hooks.select(null));

  const moods = row('Mood');
  for (const [name, [hex]] of Object.entries(MOODS)) {
    const c = new THREE.Color(hex);
    button(moods, name, () => hooks.send({ type: 'mood', name, color: [c.r * 255, c.g * 255, c.b * 255].map(Math.round) as [number, number, number] }));
  }
  button(moods, 'none', () => hooks.send({ type: 'mood', name: 'none', color: [0, 0, 0] }));

  document.body.appendChild(panel);
  // Start like the phone at the peek detent.
  hooks.send({ type: 'viewport', insetTop: INSETS.peek[0], insetBottom: INSETS.peek[1] });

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
