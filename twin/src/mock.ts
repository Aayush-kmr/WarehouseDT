// Browser-only dev harness: fake Home Assistant states and a control panel that drives the twin through
// the same bridge messages the app sends. Not used inside the iOS app (isNative() is true there).
import * as THREE from 'three';
import type { Device, HAState } from './types';
import type { StateStore } from './state';
import { CAMERA_PRESETS, DRAG_MODES, TABS, type Inbound, type Outbound } from './bridge';
import { SCENARIOS, type Scenario } from './scenarios';

const st = (entity_id: string, state: string, attributes: Record<string, unknown> = {}): HAState => ({
  entity_id,
  state,
  attributes,
  last_changed: new Date().toISOString(),
});

export interface MockHooks {
  scenario(name: Scenario): void;
  /** People (design 11): the activity ids from people.json, the time of day for the brain. */
  people: { id: string; name: string }[];
  activities: { id: string; label: string }[];
  setHour(h: number | null): void;
  send(msg: Inbound): void;
  select(deviceId: string | null): void;
  /** Run an easter egg directly (car_rev takes a bay id). */
  egg(name: 'car_rev' | 'comfy_couch' | 'party' | 'diorama', arg?: string): void;
  cars: { id: string; model?: string }[];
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

  const dragRow = row('One finger');
  for (const mode of DRAG_MODES) button(dragRow, mode, () => hooks.send({ type: 'dragMode', mode }));

  // --- Sheet drag, previews, tilt, shake and the eggs ---------------------------------------------------
  const slider = (parent: HTMLElement, label: string, min: number, max: number, value: number, step: number, input: (v: number) => void, change?: (v: number) => void) => {
    const wrap = document.createElement('label');
    wrap.className = 'slider';
    wrap.textContent = label;
    const r = document.createElement('input');
    r.type = 'range';
    r.min = String(min);
    r.max = String(max);
    r.step = String(step);
    r.value = String(value);
    r.oninput = () => input(Number(r.value));
    if (change) r.onchange = () => change(Number(r.value));
    wrap.appendChild(r);
    parent.appendChild(wrap);
    return r;
  };
  const drag = row('Sheet drag');
  const H = window.innerHeight;
  const detents = Object.values(INSETS).slice(1).map(([, b]) => (b * H) / 874);
  const sendInsets = (bottom: number, interactive: boolean) => hooks.send({ type: 'viewport', insetTop: INSETS.peek[0], insetBottom: bottom, interactive });
  const sheetSlider = slider(drag, 'bottom inset', 150, 768, INSETS.peek[1], 1, (v) => sendInsets(v, true), (v) => {
    // Release: snap to the nearest detent, as the sheet does (motion 2).
    const near = detents.reduce((a, b) => (Math.abs(b - v) < Math.abs(a - v) ? b : a));
    sheetSlider.value = String(near);
    sendInsets(near, false);
  });
  button(drag, 'Sweep', () => {
    // Peek to full and back, then a pull below peek: insets every frame, then the final settle.
    const keys = [[0, 266], [0.9, 768], [1.8, 266], [2.4, 170], [2.9, 170]];
    const t0 = performance.now();
    const tick = () => {
      const t = (performance.now() - t0) / 1000;
      const i = keys.findIndex((k) => k[0] > t);
      if (i < 0) return sendInsets(INSETS.peek[1], false);
      const [ta, a] = keys[i - 1];
      const [tb, b] = keys[i];
      const k = (t - ta) / (tb - ta);
      sendInsets(a + (b - a) * (0.5 - 0.5 * Math.cos(Math.PI * k)), true);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });

  const pv = row('Preview');
  const first = (k: Device['kind']) => byKind(k)[0];
  const cave = devices.find((d) => d.kind === 'light' && d.zone === 'man_cave') ?? first('light');
  const previewOf = (d: Device | undefined, attributes: Record<string, unknown>) => d && hooks.send({ type: 'preview', deviceId: d.id, attributes });
  const commit = (d: Device | undefined, state: string, attrs: Record<string, unknown>) => d && patch(d.entity_id, state, attrs);
  slider(pv, 'garage', 0, 100, 0, 1, (v) => previewOf(first('garage_door'), { current_position: v * 0.15 }), (v) => {
    const g = first('garage_door');
    if (!g) return;
    if (v >= 85) toggleGarage(g); // past the threshold (and Face ID): the real door takes over
    else hooks.send({ type: 'preview', deviceId: g.id, clear: true });
  });
  slider(pv, 'brightness', 0, 255, 190, 1, (v) => previewOf(cave, { brightness: v }), (v) => commit(cave, v > 0 ? 'on' : 'off', { brightness: v }));
  slider(pv, 'warmth', 2200, 6500, 2700, 50, (v) => previewOf(cave, { color_temp_kelvin: v }), (v) => commit(cave, 'on', { color_temp_kelvin: v, rgb_color: undefined }));
  const hueRgb = (h: number) => {
    const c = new THREE.Color().setHSL(h / 360, 1, 0.5);
    return [c.r, c.g, c.b].map((x) => Math.round(x * 255));
  };
  slider(pv, 'strip color', 0, 360, 25, 1, (v) => previewOf(first('light_strip'), { rgb_color: hueRgb(v) }), (v) => commit(first('light_strip'), 'on', { rgb_color: hueRgb(v), effect: 'None' }));
  slider(pv, 'thermostat', 60, 80, 68, 1, (v) => previewOf(first('thermostat'), { temperature: v }), (v) => {
    const t = first('thermostat');
    const cur = Number(store.get(t?.entity_id)?.attributes['current_temperature'] ?? 68);
    commit(t, 'heat', { temperature: v, hvac_action: v > cur ? 'heating' : 'idle' });
  });
  slider(pv, 'volume', 0, 1, 0.3, 0.01, (v) => previewOf(first('soundbar'), { volume_level: v }), (v) => commit(first('soundbar'), 'on', { volume_level: v }));
  button(pv, 'Fail (clear all)', () => devices.forEach((d) => hooks.send({ type: 'preview', deviceId: d.id, clear: true })));

  const tiltRow = row('Tilt');
  const tilt = { pitch: 0, roll: 0 };
  const sendTilt = () => hooks.send({ type: 'tilt', pitch: tilt.pitch, roll: tilt.roll });
  const pitch = slider(tiltRow, 'pitch', -0.5, 0.5, 0, 0.01, (v) => ((tilt.pitch = v), sendTilt()));
  const roll = slider(tiltRow, 'roll', -0.5, 0.5, 0, 0.01, (v) => ((tilt.roll = v), sendTilt()));
  button(tiltRow, 'Level', () => {
    tilt.pitch = tilt.roll = 0;
    pitch.value = roll.value = '0';
    sendTilt();
  });

  const eggRow = row('Eggs');
  button(eggRow, 'Shake', () => hooks.send({ type: 'shake' }));
  for (const c of hooks.cars) button(eggRow, `Rev ${(c.model ?? c.id).replace(/^(bmw|porsche|lamborghini)_/, '')}`, () => hooks.egg('car_rev', c.id));
  button(eggRow, 'Couch', () => hooks.egg('comfy_couch'));
  button(eggRow, 'Diorama', () => hooks.egg('diorama'));

  // --- People: presence, ghost mode, override per person; the PS5; the time of day ------------------------
  const presence = new Map(hooks.people.map((p) => [p.id, { id: p.id, present: false, ghost: false, override: null as string | null, since: null as string | null }]));
  const sendPeople = () => hooks.send({ type: 'people', people: [...presence.values()] });
  for (const p of hooks.people) {
    const r = row(p.name);
    const st = presence.get(p.id)!;
    button(r, 'Away', (b) => {
      st.present = !st.present;
      st.since = st.present ? new Date().toISOString() : null;
      b.textContent = st.present ? 'Here' : 'Away';
      sendPeople();
    });
    button(r, 'Ghost: off', (b) => {
      st.ghost = !st.ghost;
      b.textContent = `Ghost: ${st.ghost ? 'on' : 'off'}`;
      sendPeople();
    });
    const sel = document.createElement('select');
    for (const [v, label] of [['', 'Automatic'], ...hooks.activities.map((a) => [a.id, a.label])]) {
      const o = document.createElement('option');
      o.value = v;
      o.textContent = label;
      sel.appendChild(o);
    }
    sel.onchange = () => {
      st.override = sel.value || null;
      sendPeople();
    };
    r.appendChild(sel);
  }
  const house = row('House');
  button(house, 'PS5', () =>
    byKind('game_console').forEach((d) => {
      const on = store.get(d.entity_id)?.state === 'playing';
      patch(d.entity_id, on ? 'off' : 'playing', on ? { media_title: undefined } : { media_title: 'Gran Turismo 7' });
    }),
  );
  slider(house, 'time of day', 0, 24, new Date().getHours(), 0.25, (v) => hooks.setHour(v));
  button(house, 'Local time', () => hooks.setHour(null));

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
    if (msg.type === 'personTap' || msg.type === 'personLongPress' || msg.type === 'personActivity') {
      console.debug('[twin -> app]', msg);
    } else if (msg.type === 'tap') {
      const d = devices.find((x) => x.id === msg.deviceId);
      if (d) toggle(d);
    } else if (msg.type === 'haptic') {
      console.debug(`[twin -> app] haptic ${msg.style}${msg.count ? ` x${msg.count}` : ''}`);
    } else if (msg.type !== 'anchors') {
      console.debug('[twin -> app]', msg);
    }
  });
}
