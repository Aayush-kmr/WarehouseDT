// Named scenarios: complete Home Assistant state sets for the browser mock, debug.setState and shots.
import type { Device, HAState } from './types';

export const SCENARIOS = ['idle', 'party', 'garage_open', 'co_alert', 'night', 'heating'] as const;
export type Scenario = (typeof SCENARIOS)[number];

const st = (entity_id: string, state: string, attributes: Record<string, unknown> = {}): HAState => ({
  entity_id,
  state,
  attributes,
  last_changed: new Date(0).toISOString(),
});

interface Knobs {
  caveLight: [number, Record<string, unknown>] | null; // brightness 0..255 and color attrs, null = off
  parkingLight: [number, Record<string, unknown>] | null;
  strip: [number, number[], string] | null; // brightness, rgb, effect
  tv: boolean;
  soundbar: number | null; // volume
  garage: 'open' | 'closed';
  co: number;
  heating: boolean;
  motion: boolean;
}

const WARM = { color_temp_kelvin: 2700 };
const NEUTRAL = { color_temp_kelvin: 3000 };

const KNOBS: Record<Scenario, Knobs> = {
  idle: {
    caveLight: [190, WARM],
    parkingLight: [200, NEUTRAL],
    strip: [170, [255, 150, 70], 'None'],
    tv: false,
    soundbar: null,
    garage: 'closed',
    co: 2,
    heating: false,
    motion: false,
  },
  party: {
    caveLight: [150, { rgb_color: [255, 40, 160] }],
    parkingLight: [90, { rgb_color: [80, 60, 255] }],
    strip: [255, [255, 255, 255], 'Rainbow'],
    tv: true,
    soundbar: 0.7,
    garage: 'closed',
    co: 0,
    heating: false,
    motion: true,
  },
  garage_open: {
    caveLight: [190, WARM],
    parkingLight: [230, NEUTRAL],
    strip: [150, [150, 70, 255], 'None'],
    tv: false,
    soundbar: null,
    garage: 'open',
    co: 0,
    heating: false,
    motion: true,
  },
  co_alert: {
    caveLight: [190, WARM],
    parkingLight: [200, NEUTRAL],
    strip: [120, [150, 70, 255], 'None'],
    tv: false,
    soundbar: null,
    garage: 'closed',
    co: 45,
    heating: false,
    motion: false,
  },
  heating: {
    caveLight: [190, WARM],
    parkingLight: [200, NEUTRAL],
    strip: [150, [255, 150, 70], 'None'],
    tv: false,
    soundbar: null,
    garage: 'closed',
    co: 2,
    heating: true,
    motion: false,
  },
  night: {
    caveLight: null,
    parkingLight: null,
    strip: [60, [60, 90, 255], 'None'],
    tv: false,
    soundbar: null,
    garage: 'closed',
    co: 0,
    heating: true,
    motion: false,
  },
};

export function scenarioStates(name: Scenario, devices: Device[]): HAState[] {
  const k = KNOBS[name];
  const out: HAState[] = [];
  for (const d of devices) {
    const e = d.entity_id;
    switch (d.kind) {
      case 'light':
      case 'switch': {
        const v = d.zone === 'man_cave' ? k.caveLight : k.parkingLight;
        out.push(v ? st(e, 'on', { brightness: v[0], ...v[1] }) : st(e, 'off'));
        break;
      }
      case 'light_strip':
        out.push(k.strip ? st(e, 'on', { brightness: k.strip[0], rgb_color: k.strip[1], effect: k.strip[2] }) : st(e, 'off'));
        break;
      case 'garage_door':
        out.push(st(e, k.garage, { current_position: k.garage === 'open' ? 100 : 0 }));
        break;
      case 'tv':
        out.push(st(e, k.tv ? 'on' : 'off'));
        break;
      case 'game_console':
        out.push(st(e, 'off'));
        break;
      case 'soundbar':
        out.push(k.soundbar !== null ? st(e, 'on', { volume_level: k.soundbar }) : st(e, 'off', { volume_level: 0.3 }));
        break;
      case 'thermostat':
        out.push(
          st(e, 'heat', {
            current_temperature: k.heating ? 64 : 68,
            temperature: 68,
            hvac_action: k.heating ? 'heating' : 'idle',
          }),
        );
        break;
      case 'air_quality':
        out.push(st(e, String(k.co), { unit_of_measurement: 'ppm' }));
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
        out.push(st(e, k.motion ? 'on' : 'off'));
        break;
    }
  }
  return out;
}
