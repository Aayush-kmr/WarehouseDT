// Types mirror contracts/schema. Keep them in sync when the contracts change.

export type Vec2 = [number, number];
export type Vec3 = [number, number, number];
export type Rect = [number, number, number, number];

export interface Layout {
  version: 1;
  units: 'm';
  estimated?: boolean;
  building: { width: number; length: number; height: number };
  openings: { id: string; wall: 'front' | 'back' | 'left' | 'right'; from: number; to: number; height: number }[];
  zones: { id: string; name: string; rect: Rect; style: 'rug' | 'room' | 'none'; wallHeight?: number }[];
  parking: { id: string; center: Vec2; size: Vec2; model?: 'bmw_m5' | 'bmw_x5' | 'porsche_taycan' | 'lamborghini_revuelto'; color?: string }[];
  furniture: {
    id: string;
    type: 'tv_stand' | 'u_couch' | 'table' | 'speaker' | 'tool_cabinet' | 'workbench_desk' | 'console';
    center?: Vec2;
    size?: Vec2;
    rect?: Rect;
    height?: number;
    open?: '-x' | '+x' | '-z' | '+z';
  }[];
}

export type DeviceKind =
  | 'light'
  | 'light_strip'
  | 'garage_door'
  | 'tv'
  | 'soundbar'
  | 'game_console'
  | 'thermostat'
  | 'air_quality'
  | 'temp_sensor'
  | 'camera'
  | 'motion_sensor'
  | 'contact_sensor'
  | 'switch';

export interface Device {
  id: string;
  name: string;
  kind: DeviceKind;
  entity_id: string;
  related?: Record<string, string>;
  zone?: string;
  position: Vec3;
  facing?: Vec2;
  length?: number;
  axis?: 'x' | 'z';
  placeholder?: boolean;
}

export interface DeviceFile {
  version: 1;
  devices: Device[];
}

/** Home Assistant state object, passed through unchanged. */
export interface HAState {
  entity_id: string;
  state: string;
  attributes: Record<string, unknown>;
  last_changed?: string;
}
