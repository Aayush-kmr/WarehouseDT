// Walking paths between spots (design.md 11.3): a visibility graph around the cars and furniture, A* on it.
// Pure logic in layout meters [x, z] (no three.js), unit-tested in scripts/people-test.mjs.
import type { Layout } from '../types';
import type { SpotDef } from './brain';

export type XZ = [number, number];
/** Axis-aligned rectangle [x0, z0, x1, z1]. */
export type Rect = [number, number, number, number];

/** Half the avatar's footprint: obstacles grow by this much, so the walker's center keeps clear. */
export const BODY_R = 0.3;

/** Small props (stand, speaker, pouf, plants, side table) keep a small margin: the man cave is snug. */
export const PROP_R = 0.1;
const SMALL = new Set(['tv_stand', 'speaker']);

/** Everything that stands on the floor, from the layout (plus the man cave props the Blender script adds). */
export function obstacles(layout: Layout): Rect[] {
  return walkBlocks(layout).map(([r]) => r);
}

/** Obstacles with how far a walker's center keeps away from each. */
export function walkBlocks(layout: Layout): [Rect, number][] {
  const out: [Rect, number][] = [];
  const big = (r: Rect) => out.push([r, BODY_R]);
  const small = (r: Rect) => out.push([r, PROP_R]);
  for (const bay of layout.parking) {
    const [cx, cz] = bay.center;
    const [w, l] = bay.size;
    big([cx - w / 2, cz - l / 2, cx + w / 2, cz + l / 2]);
  }
  for (const f of layout.furniture) {
    if (f.type === 'console') continue; // on the stand
    // The low coffee table sits in the couch's opening: walkers step past it (otherwise the pit is sealed off).
    if (f.type === 'table') continue;
    if (f.type === 'u_couch' && f.rect) {
      // The U as three seats around an open pit (open toward -x): you can walk into the pit.
      const [x0, z0, x1, z1] = f.rect;
      const d = 0.95;
      big([x1 - d, z0, x1, z1]);
      big([x0, z0, x1, z0 + d]);
      big([x0, z1 - d, x1, z1]);
      continue;
    }
    if (f.rect) {
      big(f.rect as Rect);
      continue;
    }
    if (!f.center) continue;
    const [cx, cz] = f.center;
    const [sx, sz] = f.size ?? [0.34, 0.34];
    const r: Rect = [cx - sx / 2, cz - sz / 2, cx + sx / 2, cz + sz / 2];
    if (SMALL.has(f.type)) small(r);
    else big(r);
    if (f.type === 'tv_stand') {
      // The freestanding media wall behind the stand.
      const px = cx - sx / 2 - 0.2;
      big([px - 0.12, cz - 1.6, px + 0.02, cz + 1.6]);
    }
  }
  for (const z of layout.zones) if (z.style === 'room' && z.rect) big(z.rect as Rect);
  // Man cave props from the model script: side table with the lamp, pouf, two big plants.
  const couch = layout.furniture.find((f) => f.type === 'u_couch')?.rect;
  const cave = layout.zones.find((z) => z.id === 'man_cave')?.rect;
  if (couch) small(around(couch[0] - 0.45, couch[3] - 0.4, 0.25));
  if (cave) {
    small(around(cave[0] + 1.3, cave[1] + 1.0, 0.3));
    small(around(cave[0] + 0.45, cave[1] + 0.45, 0.32));
    small(around(cave[2] - 0.35, cave[3] - 0.35, 0.25));
  }
  return out;
}

const around = (x: number, z: number, r: number): Rect => [x - r, z - r, x + r, z + r];
const grow = (r: Rect, d: number): Rect => [r[0] - d, r[1] - d, r[2] + d, r[3] + d];
const inside = (p: XZ, r: Rect) => p[0] > r[0] && p[0] < r[2] && p[1] > r[1] && p[1] < r[3];

/** True if the segment a-b passes through the rectangle (Liang-Barsky). */
export function segmentHits(a: XZ, b: XZ, r: Rect): boolean {
  let t0 = 0;
  let t1 = 1;
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const clip = (p: number, q: number) => {
    if (Math.abs(p) < 1e-12) return q >= 0;
    const t = q / p;
    if (p < 0) {
      if (t > t1) return false;
      if (t > t0) t0 = t;
    } else {
      if (t < t0) return false;
      if (t < t1) t1 = t;
    }
    return true;
  };
  if (!clip(-dx, a[0] - r[0]) || !clip(dx, r[2] - a[0]) || !clip(-dz, a[1] - r[1]) || !clip(dz, r[3] - a[1])) return false;
  return t1 - t0 > 1e-6;
}

export class PathGraph {
  readonly blocks: Rect[];
  readonly nodes: XZ[] = [];
  private edges: number[][] = [];
  private bounds: Rect;
  /** Each spot's approach point: where a walk ends before stepping onto the spot (seats, desks). */
  readonly approach = new Map<string, XZ>();

  constructor(
    layout: Layout,
    readonly spots: SpotDef[],
  ) {
    const { width: W, length: L } = layout.building;
    this.bounds = [0.3, 0.3, W - 0.3, L - 0.3];
    this.blocks = walkBlocks(layout).map(([r, d]) => grow(r, d));
    // Corner nodes just outside every grown obstacle.
    for (const r of this.blocks) {
      const e = 0.04;
      for (const p of [
        [r[0] - e, r[1] - e],
        [r[2] + e, r[1] - e],
        [r[2] + e, r[3] + e],
        [r[0] - e, r[3] + e],
      ] as XZ[])
        if (this.free(p)) this.nodes.push(p);
    }
    for (const s of spots) {
      const a = this.findApproach(s);
      this.approach.set(s.id, a);
      this.nodes.push(a);
    }
    this.edges = this.nodes.map(() => []);
    for (let i = 0; i < this.nodes.length; i++)
      for (let j = i + 1; j < this.nodes.length; j++)
        if (this.clear(this.nodes[i], this.nodes[j])) {
          this.edges[i].push(j);
          this.edges[j].push(i);
        }
  }

  /** A point a walker's center may stand on. */
  free(p: XZ): boolean {
    const b = this.bounds;
    if (p[0] < b[0] || p[0] > b[2] || p[1] < b[1] || p[1] > b[3]) return false;
    return !this.blocks.some((r) => inside(p, r));
  }

  /** A straight walk between two free points. */
  clear(a: XZ, b: XZ): boolean {
    return !this.blocks.some((r) => segmentHits(a, b, r));
  }

  /** Where a walk to this spot ends: the spot itself if it is free, else the nearest free point in front of it. */
  private findApproach(s: SpotDef): XZ {
    const p = s.position;
    if (this.free(p)) return [p[0], p[1]];
    const f = s.facing ?? [0, 1];
    // In front of the spot (where its facing points, never behind a backrest) and close.
    // Standing spots face their work (a desk, a cabinet): when nothing in front is free, step in from behind.
    let best: XZ | undefined;
    let bestScore = Infinity;
    for (const minFront of [0.2, -1.01]) {
      if (best) break;
      for (const r of [0.45, 0.6, 0.75, 0.9, 1.05, 1.2, 1.4, 1.6])
        for (let k = 0; k < 32; k++) {
          const a = (k / 32) * Math.PI * 2;
          const front = Math.cos(a) * f[0] + Math.sin(a) * f[1];
          if (front < minFront) continue;
          const q: XZ = [p[0] + Math.cos(a) * r, p[1] + Math.sin(a) * r];
          if (!this.free(q)) continue;
          const score = r - 1.2 * front;
          if (score < bestScore) {
            bestScore = score;
            best = q;
          }
        }
    }
    return best ?? [p[0], p[1]];
  }

  /** A walk from a point to a spot: free waypoints, then the approach and the spot itself. */
  route(from: XZ, to: string | XZ): XZ[] {
    const spot = typeof to === 'string' ? this.spots.find((s) => s.id === to) : undefined;
    const goal: XZ = typeof to === 'string' ? (this.approach.get(to) ?? spot!.position) : to;
    const end: XZ[] = spot && (spot.position[0] !== goal[0] || spot.position[1] !== goal[1]) ? [goal, [...spot.position] as XZ] : [goal];
    // Leaving a seat: step out to the nearest free point first.
    const start: XZ[] = [from];
    let s = from;
    if (!this.free(s)) {
      const out = this.nearestFree(s);
      start.push(out);
      s = out;
    }
    if (this.clear(s, goal)) return dedupe([...start, ...end]);
    const path = this.astar(s, goal);
    return dedupe([...start, ...path, ...end]);
  }

  private nearestFree(p: XZ): XZ {
    for (const s of this.spots) {
      const a = this.approach.get(s.id)!;
      if (Math.hypot(s.position[0] - p[0], s.position[1] - p[1]) < 0.05) return a;
    }
    for (const r of [0.3, 0.5, 0.7, 0.9, 1.2, 1.6])
      for (let k = 0; k < 16; k++) {
        const a = (k / 16) * Math.PI * 2;
        const q: XZ = [p[0] + Math.cos(a) * r, p[1] + Math.sin(a) * r];
        if (this.free(q)) return q;
      }
    return p;
  }

  private astar(a: XZ, b: XZ): XZ[] {
    const n = this.nodes.length;
    const A = n;
    const B = n + 1;
    const pts = [...this.nodes, a, b];
    const nbr = (i: number): number[] => {
      if (i === A) return [...this.nodes.keys(), B].filter((j) => this.clear(a, pts[j]));
      if (i === B) return [];
      const list = this.edges[i].slice();
      if (this.clear(pts[i], b)) list.push(B);
      return list;
    };
    const d = (i: number, j: number) => Math.hypot(pts[i][0] - pts[j][0], pts[i][1] - pts[j][1]);
    const g = new Map<number, number>([[A, 0]]);
    const came = new Map<number, number>();
    const open = new Set([A]);
    while (open.size) {
      let cur = -1;
      let best = Infinity;
      for (const i of open) {
        const f = (g.get(i) ?? Infinity) + d(i, B);
        if (f < best) {
          best = f;
          cur = i;
        }
      }
      if (cur === B) {
        const out: XZ[] = [];
        for (let k = came.get(B); k !== undefined && k !== A; k = came.get(k)) out.unshift(pts[k]);
        return out;
      }
      open.delete(cur);
      for (const j of nbr(cur)) {
        const tg = g.get(cur)! + d(cur, j);
        if (tg < (g.get(j) ?? Infinity)) {
          g.set(j, tg);
          came.set(j, cur);
          open.add(j);
        }
      }
    }
    return []; // no route: walk straight (should not happen in a connected warehouse)
  }
}

function dedupe(pts: XZ[]): XZ[] {
  const out: XZ[] = [];
  for (const p of pts) {
    const q = out[out.length - 1];
    if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > 0.02) out.push(p);
  }
  return out;
}

/** Length of a polyline. */
export const pathLength = (pts: XZ[]): number => pts.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]), 0);
