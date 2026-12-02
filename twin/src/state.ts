import type { HAState } from './types';

type Listener = (entityId: string) => void;

/** Latest Home Assistant state per entity, plus change notifications. */
export class StateStore {
  private states = new Map<string, HAState>();
  private listeners = new Set<Listener>();

  get(entityId: string | undefined): HAState | undefined {
    return entityId ? this.states.get(entityId) : undefined;
  }

  set(state: HAState): void {
    this.states.set(state.entity_id, state);
    for (const l of this.listeners) l(state.entity_id);
  }

  setMany(states: HAState[]): void {
    for (const s of states) this.set(s);
  }

  all(): HAState[] {
    return [...this.states.values()];
  }

  onChange(l: Listener): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }
}

export const num = (v: unknown, fallback = 0): number => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? parseFloat(v) : NaN;
  return Number.isFinite(n) ? n : fallback;
};

export const isOn = (s: HAState | undefined): boolean =>
  !!s && ['on', 'open', 'opening', 'playing', 'paused', 'idle', 'heat', 'heating'].includes(s.state);

/** A game console counts as on unless it is off, in standby or unavailable (design 11.3: "not off"). */
export const consoleOn = (s: HAState | undefined): boolean => !!s && !['off', 'standby', 'unavailable', 'unknown'].includes(s.state);
