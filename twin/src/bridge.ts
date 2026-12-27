// Implements contracts/bridge-protocol.md version 1.5 (1.1 to 1.5 are additive over v1).
import type { PresenceIn } from './people/brain';
import type { DeviceFile, HAState, Layout, Vec3 } from './types';

export const BRIDGE_VERSION = 1;

export type CameraPreset = 'overview' | 'man_cave' | 'garage' | 'parking' | 'top';
export const CAMERA_PRESETS: CameraPreset[] = ['overview', 'man_cave', 'garage', 'parking', 'top'];
export type Tab = 'devices' | 'glow' | 'moods' | 'climate';
/** What a one-finger drag on the model does. */
export type DragMode = 'pan' | 'orbit';
export const DRAG_MODES: DragMode[] = ['pan', 'orbit'];
export const TABS: Tab[] = ['devices', 'glow', 'moods', 'climate'];

export type Inbound =
  | { type: 'init'; states?: HAState[]; devices?: DeviceFile; layout?: Layout; entityOverrides?: Record<string, string> }
  | { type: 'states'; states: HAState[] }
  | { type: 'state'; state: HAState }
  | { type: 'mode'; mode: 'view' | 'edit' }
  | { type: 'place'; deviceId: string }
  | { type: 'focus'; deviceId: string }
  | { type: 'tab'; tab: Tab }
  | { type: 'camera'; preset: CameraPreset }
  | { type: 'select'; deviceId: string | null }
  | { type: 'mood'; name: string; color: [number, number, number] }
  | { type: 'layer'; security: boolean }
  | { type: 'viewport'; insetTop: number; insetBottom: number; interactive?: boolean }
  | { type: 'prefs'; reduceMotion: boolean }
  | { type: 'status'; online: boolean }
  | { type: 'preview'; deviceId: string; attributes?: Record<string, unknown>; clear?: boolean }
  | { type: 'tilt'; pitch: number; roll: number }
  | { type: 'shake' }
  | { type: 'people'; people: PresenceIn[] }
  | { type: 'dragMode'; mode: DragMode };

export type HapticStyle = 'light' | 'medium' | 'heavy' | 'soft' | 'rigid' | 'success' | 'warning';
export type EggName = 'car_rev' | 'comfy_couch' | 'party' | 'diorama';
export const EGGS: EggName[] = ['car_rev', 'comfy_couch', 'party', 'diorama'];

export type Outbound =
  | { type: 'ready'; version: number }
  | { type: 'tap'; deviceId: string; entityId: string }
  | { type: 'placed'; deviceId: string; position: Vec3 }
  | { type: 'log'; level: 'debug' | 'info' | 'warn' | 'error'; message: string }
  | { type: 'anchors'; anchors: Record<string, [number, number, boolean]> }
  | { type: 'shown'; ms: number }
  | { type: 'haptic'; style: HapticStyle; count?: number; interval?: number }
  | { type: 'want'; tilt: boolean }
  | { type: 'egg'; name: EggName; active: boolean }
  | { type: 'cameraMoved'; moved: boolean }
  | { type: 'personActivity'; id: string; activity: string; spot: string; with?: string }
  | { type: 'personTap'; id: string }
  | { type: 'personLongPress'; id: string };

interface WebkitWindow {
  webkit?: { messageHandlers?: { homedt?: { postMessage(msg: unknown): void } } };
  homedt?: { receive(msg: Inbound | string): void };
}

const w = window as unknown as WebkitWindow;

/** True when running inside the iOS app's WKWebView (or a test harness that provides the handler). */
export const isNative = (): boolean => !!w.webkit?.messageHandlers?.homedt;

export function send(msg: Outbound): void {
  if (isNative()) {
    w.webkit!.messageHandlers!.homedt!.postMessage(msg);
  } else {
    window.dispatchEvent(new CustomEvent<Outbound>('homedt:out', { detail: msg }));
  }
}

export function listen(handler: (msg: Inbound) => void): void {
  w.homedt = {
    receive(raw) {
      try {
        const msg = typeof raw === 'string' ? (JSON.parse(raw) as Inbound) : raw;
        if (!msg || typeof msg !== 'object' || typeof (msg as { type?: unknown }).type !== 'string') return;
        handler(msg);
      } catch (err) {
        send({ type: 'log', level: 'error', message: `bad inbound message: ${String(err)}` });
      }
    },
  };
}
