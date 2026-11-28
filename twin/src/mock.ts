// Browser-only dev harness: fake Home Assistant states and a control panel.
// Not used inside the iOS app (isNative() is true there).
import type { Device, HAState } from './types';
import type { StateStore } from './state';
import type { Outbound } from './bridge';

const st = (entity_id: string, state: string, attributes: Record<string, unknown> = {}): HAState => ({
  entity_id,
  state,
  attributes,
  last_changed: new Date().toISOString(),
});

function initialStates(devices: Device[]): HAState[] {
  const out: HAState[] = [];
  for (const d of devices) {
    const e = d.entity_id;
    switch (d.kind) {
      case 'light':
      case 'switch':
        out.push(st(e, 'on', { brightness: 170, color_temp_kelvin: 3000 }));
        break;
      case 'light_strip':
        out.push(st(e, 'on', { brightness: 230, rgb_color: [170, 60, 255], effect: 'None' }));
        break;
      case 'garage_door':
        out.push(st(e, 'closed'));
        break;
      case 'tv':
        out.push(st(e, 'on'));
        break;
      case 'soundbar':
        out.push(st(e, 'on', { volume_level: 0.4 }));
        break;
      case 'thermostat':
        out.push(st(e, 'heat', { current_temperature: 66, temperature: 68, hvac_action: 'heating' }));
        break;
      case 'air_quality':
        out.push(st(e, '0', { unit_of_measurement: 'ppm' }));
        break;
      case 'temp_sensor':
        out.push(st(e, '70.2', { unit_of_measurement: '°F' }));
        if (d.related?.['humidity']) out.push(st(d.related['humidity'], '41', { unit_of_measurement: '%' }));
        break;
      case 'camera':
        out.push(st(e, 'idle'));
        break;
      case 'motion_sensor':
      case 'contact_sensor':
        out.push(st(e, 'off'));
        break;
    }
  }
  return out;
}

export function startMock(store: StateStore, devices: Device[]): void {
  store.setMany(initialStates(devices));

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
  const toggleGarage = (d: Device) => {
    const s = store.get(d.entity_id);
    const opening = s?.state === 'closed' || s?.state === 'closing';
    patch(d.entity_id, opening ? 'opening' : 'closing');
    setTimeout(() => patch(d.entity_id, opening ? 'open' : 'closed'), 4000);
  };

  const panel = document.createElement('div');
  panel.className = 'mock-panel';
  const button = (text: string, fn: () => void) => {
    const b = document.createElement('button');
    b.textContent = text;
    b.onclick = fn;
    panel.appendChild(b);
  };

  button('Garage', () => byKind('garage_door').forEach(toggleGarage));
  button('Lights', () => [...byKind('light'), ...byKind('light_strip')].forEach(toggle));
  button('Party', () =>
    byKind('light_strip').forEach((d) => {
      const s = store.get(d.entity_id);
      const on = s?.attributes['effect'] === 'Rainbow';
      patch(d.entity_id, 'on', { effect: on ? 'None' : 'Rainbow' });
    }),
  );
  button('TV', () => [...byKind('tv'), ...byKind('soundbar')].forEach(toggle));
  button('Heat', () =>
    byKind('thermostat').forEach((d) => {
      const heating = store.get(d.entity_id)?.attributes['hvac_action'] === 'heating';
      patch(d.entity_id, heating ? 'off' : 'heat', { hvac_action: heating ? 'idle' : 'heating' });
    }),
  );
  const coSteps = ['0', '12', '45'];
  let coIdx = 0;
  button('CO level', () => {
    coIdx = (coIdx + 1) % coSteps.length;
    byKind('air_quality').forEach((d) => patch(d.entity_id, coSteps[coIdx]));
  });
  button('Motion', () => byKind('motion_sensor').forEach(toggle));
  document.body.appendChild(panel);

  // Tapping a device in the browser toggles it, standing in for the app's control card.
  window.addEventListener('homedt:out', (e) => {
    const msg = (e as CustomEvent<Outbound>).detail;
    if (msg.type === 'tap') {
      const d = devices.find((x) => x.id === msg.deviceId);
      if (d) toggle(d);
    } else {
      console.debug('[twin -> app]', msg);
    }
  });
}
