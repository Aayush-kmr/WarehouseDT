// Implements contracts/bridge-protocol.md (version 1.1; all 1.1 messages are additive).
import type { DeviceFile, HAState, Layout, Vec3 } from './types';

export const BRIDGE_VERSION = 1;

export type CameraPreset = 'overview' | 'man_cave' | 'garage' | 'parking';
export type Tab = 'devices' | 'glow' | 'moods' | 'climate';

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
  | { type: 'layer'; security: boolean };

export type Outbound =
  | { type: 'ready'; version: number }
  | { type: 'tap'; deviceId: string; entityId: string }
  | { type: 'placed'; deviceId: string; position: Vec3 }
  | { type: 'log'; level: 'debug' | 'info' | 'warn' | 'error'; message: string }
  | { type: 'anchors'; anchors: Record<string, [number, number, boolean]> };

interface WebkitWindow {
  webkit?: { messageHandlers?: { homedt?: { postMessage(msg: unknown): void } } };
  homedt?: { receive(msg: Inbound | string): void };
}

const w = window as unknown as WebkitWindow;

/** True when running inside the iOS app's WKWebView. */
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
        handler(msg);
      } catch (err) {
        send({ type: 'log', level: 'error', message: `bad inbound message: ${String(err)}` });
      }
    },
  };
}
