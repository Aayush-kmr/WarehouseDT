// The avatars' brain (design.md 11.3): who does what, where. Pure logic (no three.js) so it runs in unit tests
// (scripts/people-test.mjs). Times are seconds on the brain's own clock (the twin clock, sped up in clips).

export interface PersonDef {
  id: string;
  name: string;
  home_spot: string;
  marker_color?: string;
}
export interface SpotDef {
  id: string;
  position: [number, number];
  facing?: [number, number];
}
export interface ActivityDef {
  id: string;
  label: string;
  who: string[];
  spots: string[];
  needs?: string;
}
export interface PeopleFile {
  people: PersonDef[];
  spots: SpotDef[];
  activities: ActivityDef[];
}

/** Bridge 1.4 `people` entry. */
export interface PresenceIn {
  id: string;
  present: boolean;
  ghost: boolean;
  override: string | null;
  since: string | null;
}

/** What the house is doing (from Home Assistant states and the twin's mood). */
export interface World {
  ps5: boolean;
  ps5Title?: string;
  tv: boolean;
  party: boolean;
  /** Local hour, 0..24 (fractional). */
  hour: number;
}

/** How an activity looks (the animation and props), chosen with the plan. */
export type Variant =
  | 'laptop_sit'
  | 'laptop_stand'
  | 'type_stand'
  | 'sit'
  | 'sit_chat'
  | 'gamepad'
  | 'watch'
  | 'creeper'
  | 'wrench'
  | 'parts'
  | 'handy'
  | 'dance'
  | 'nap'
  | 'watch_work';

export interface Plan {
  activity: string;
  spot: string;
  variant: Variant;
  /** The other person, when they do it together. */
  with?: string;
  /** Game title for the bubble, when known. */
  title?: string;
  /** Forced by an override or the house (PS5, TV, party, late night); otherwise chosen at random. */
  forced: string | null;
  since: number;
  /** When an unforced plan is reconsidered (4 to 10 minutes). */
  until: number;
}

export interface Change {
  id: string;
  plan: Plan | undefined;
}

export const LATE_FROM = 1;
export const LATE_TO = 6;
export const MIN_S = 240;
export const MAX_S = 600;

/** Seeded random numbers (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Everyday choices when nothing in the house decides (weights). Gaming needs the PS5 on. */
const ROUTINE: Record<string, [string, number][]> = {
  aayush: [
    ['coding', 0.6],
    ['working', 0.15],
    ['chilling', 0.25],
  ],
  sid: [
    ['fixing_car', 0.5],
    ['parts_bench', 0.17],
    ['being_handy', 0.15],
    ['chilling', 0.18],
  ],
};
const COUCH = new Set(['chilling', 'watching_tv', 'gaming', 'sleeping']);

export class Brain {
  private plans = new Map<string, Plan>();
  private here = new Map<string, { override: string | null }>();
  private world: World = { ps5: false, tv: false, party: false, hour: 12 };
  private random: () => number;
  /** Pinned variants (shots and clips): the creeper rather than a wheel, for example. */
  readonly pins = new Map<string, Variant>();

  constructor(
    readonly file: PeopleFile,
    seed = 7,
  ) {
    this.random = rng(seed);
  }

  /** Start over (shots and clips): no plans, the same random sequence. */
  reset(seed = 7): void {
    this.plans.clear();
    this.here.clear();
    this.random = rng(seed);
  }

  activity(id: string): ActivityDef | undefined {
    return this.file.activities.find((a) => a.id === id);
  }
  spot(id: string): SpotDef | undefined {
    return this.file.spots.find((s) => s.id === id);
  }
  plan(id: string): Plan | undefined {
    return this.plans.get(id);
  }
  isHere(id: string): boolean {
    return this.here.has(id);
  }

  /** Bridge `people`: who is here (present and not ghost) and their overrides. */
  setPresence(list: PresenceIn[]): void {
    const next = new Map<string, { override: string | null }>();
    for (const p of list) {
      if (!this.file.people.some((d) => d.id === p.id)) continue;
      if (p.present && !p.ghost)
        next.set(p.id, {
          override: p.override && this.activity(p.override) ? p.override : null,
        });
    }
    this.here = next;
  }

  setWorld(w: World): void {
    this.world = { ...w };
  }

  /** What the house or the person's own override asks of them right now (null: free choice). */
  forcedFor(id: string): string | null {
    const h = this.here.get(id);
    if (!h) return null;
    if (h.override) return h.override;
    if (isLate(this.world.hour)) return 'sleeping';
    if (this.world.party) return 'dancing';
    if (this.world.ps5) return 'gaming';
    if (this.world.tv) return 'watching_tv';
    return null;
  }

  /** Reconsider plans: presence or house changes, expired timers. Returns the plans that changed. */
  update(now: number): Change[] {
    const changes: Change[] = [];
    // People who left lose their plan (and spot).
    for (const id of [...this.plans.keys()]) {
      if (!this.here.has(id)) {
        this.plans.delete(id);
        changes.push({ id, plan: undefined });
      }
    }
    // Overrides first, then the rest, so a person who chose decides before the house does.
    const ids = [...this.here.keys()].sort(
      (a, b) => Number(!!this.here.get(b)!.override) - Number(!!this.here.get(a)!.override) || a.localeCompare(b),
    );
    for (const id of ids) {
      const cur = this.plans.get(id);
      const forced = this.forcedFor(id);
      const other = ids.find((x) => x !== id);
      const watching =
        cur?.variant === 'watch_work' &&
        (!other || this.plans.get(other)?.activity !== 'fixing_car' || this.plans.get(other)?.spot !== cur.spot);
      const stale = !cur || cur.forced !== forced || (forced === null && now >= cur.until) || watching;
      if (!stale) continue;
      const next = this.choose(id, forced, now);
      if (!cur || !samePlan(cur, next)) changes.push({ id, plan: next });
      this.plans.set(id, next);
    }
    // The game title follows the PS5 (the bubble shows it).
    for (const id of ids) {
      const p = this.plans.get(id)!;
      if (p.activity === 'gaming' && p.title !== this.world.ps5Title) {
        p.title = this.world.ps5Title;
        if (!changes.some((c) => c.id === id)) changes.push({ id, plan: p });
      }
    }
    // Togetherness: when both end up doing the same couch thing, say so.
    const [a, b] = ids;
    if (a && b) {
      const pa = this.plans.get(a)!;
      const pb = this.plans.get(b)!;
      const together =
        (pa.activity === pb.activity && COUCH.has(pa.activity)) || pa.variant === 'watch_work' || pb.variant === 'watch_work';
      for (const [p, other, id] of [
        [pa, b, a],
        [pb, a, b],
      ] as const) {
        const w = together ? other : undefined;
        if (p.with !== w) {
          p.with = w;
          if (p.variant === 'sit' && w) p.variant = 'sit_chat';
          if (p.variant === 'sit_chat' && !w) p.variant = 'sit';
          const c = changes.find((x) => x.id === id);
          if (c) c.plan = p;
          else changes.push({ id, plan: p });
        }
      }
    }
    return changes;
  }

  /** Who is closest to a point (the garage greeter). */
  nearest(positions: Map<string, [number, number]>, to: [number, number]): string | undefined {
    let best: string | undefined;
    let bd = Infinity;
    for (const id of this.here.keys()) {
      const p = positions.get(id);
      if (!p || this.plans.get(id)?.activity === 'sleeping') continue;
      const d = Math.hypot(p[0] - to[0], p[1] - to[1]);
      if (d < bd) {
        bd = d;
        best = id;
      }
    }
    return best;
  }

  private taken(except: string): Set<string> {
    const s = new Set<string>();
    for (const [id, p] of this.plans) if (id !== except) s.add(p.spot);
    // Away avatars rest at their home spots: keep those free.
    for (const d of this.file.people) if (d.id !== except && !this.here.has(d.id)) s.add(d.home_spot);
    return s;
  }

  private choose(id: string, forced: string | null, now: number): Plan {
    const taken = this.taken(id);
    const other = [...this.here.keys()].find((x) => x !== id);
    const otherPlan = other ? this.plans.get(other) : undefined;
    const until = forced ? Infinity : now + MIN_S + this.random() * (MAX_S - MIN_S);
    const pin = this.pins.get(id);
    const make = (activity: string, spot: string, variant: Variant): Plan => ({
      activity,
      spot,
      variant: pin && variantFor(activity, spot, () => 0) !== variantFor(activity, spot, () => 0.99) && [variantFor(activity, spot, () => 0), variantFor(activity, spot, () => 0.99)].includes(pin) ? pin : variant,
      forced,
      since: now,
      until,
      title: activity === 'gaming' ? this.world.ps5Title : undefined,
    });
    // Forced: that activity at the first free spot (couch spots next to the other person first).
    if (forced) {
      const a = this.activity(forced)!;
      const spot = this.pickSpot(a, taken, otherPlan) ?? this.fallbackSpot(a, taken);
      return make(forced, spot, variantFor(forced, spot, this.random));
    }
    // Free choice: the person's routine, weighted, with more togetherness when the other is here.
    const routine = (ROUTINE[id] ?? [['chilling', 1]]).map(([act, w]) => {
      let weight = w;
      if (otherPlan && COUCH.has(otherPlan.activity) && act === 'chilling') weight *= 3;
      return [act, weight] as [string, number];
    });
    // One fixing a car while the other watches.
    if (otherPlan?.activity === 'fixing_car' && id === 'aayush') routine.push(['watch_work', 0.35]);
    for (let tries = 0; tries < 6; tries++) {
      const act = pickWeighted(routine, this.random);
      if (act === 'watch_work')
        return {
          ...make('chilling', otherPlan!.spot, 'watch_work'),
          with: other,
        };
      const a = this.activity(act);
      if (!a) continue;
      const spot = this.pickSpot(a, taken, otherPlan);
      if (spot) return make(act, spot, variantFor(act, spot, this.random));
    }
    const chill = this.activity('chilling')!;
    const spot = this.pickSpot(chill, taken, otherPlan) ?? this.fallbackSpot(chill, taken);
    return make('chilling', spot, 'sit');
  }

  private pickSpot(a: ActivityDef, taken: Set<string>, otherPlan?: Plan): string | undefined {
    const free = a.spots.filter((s) => !taken.has(s));
    if (!free.length) return undefined;
    if (a.id === 'fixing_car') return free[Math.floor(this.random() * free.length)];
    // Couch: sit next to the other person if they're on it (the listed order keeps neighbors together).
    if (otherPlan && COUCH.has(otherPlan.activity)) {
      const near = free
        .slice()
        .sort((x, y) => dist(this.spot(x), this.spot(otherPlan.spot)) - dist(this.spot(y), this.spot(otherPlan.spot)));
      return near[0];
    }
    return free[0];
  }

  private fallbackSpot(a: ActivityDef, taken: Set<string>): string {
    // Every spot of the activity is taken: stand somewhere free nearby (the wander spot, then anything).
    const any = this.file.spots.find((s) => s.id === 'wander' && !taken.has(s.id)) ?? this.file.spots.find((s) => !taken.has(s.id));
    return any?.id ?? a.spots[0];
  }
}

export function isLate(hour: number): boolean {
  const h = ((hour % 24) + 24) % 24;
  return h >= LATE_FROM && h < LATE_TO;
}

export function variantFor(activity: string, spot: string, random: () => number): Variant {
  switch (activity) {
    case 'coding':
      return spot === 'workbench_desk' ? 'laptop_stand' : 'laptop_sit';
    case 'working':
      return 'type_stand';
    case 'gaming':
      return 'gamepad';
    case 'watching_tv':
      return 'watch';
    case 'fixing_car':
      return random() < 0.5 ? 'creeper' : 'wrench';
    case 'parts_bench':
      return 'parts';
    case 'being_handy':
      return 'handy';
    case 'dancing':
      return 'dance';
    case 'sleeping':
      return 'nap';
    default:
      return spot.startsWith('couch') ? 'sit' : 'handy';
  }
}

function pickWeighted(items: [string, number][], random: () => number): string {
  const total = items.reduce((s, [, w]) => s + w, 0);
  let r = random() * total;
  for (const [k, w] of items) {
    r -= w;
    if (r <= 0) return k;
  }
  return items[items.length - 1][0];
}

function samePlan(a: Plan, b: Plan): boolean {
  return a.activity === b.activity && a.spot === b.spot && a.variant === b.variant && a.with === b.with && a.title === b.title;
}

function dist(a?: SpotDef, b?: SpotDef): number {
  if (!a || !b) return Infinity;
  return Math.hypot(a.position[0] - b.position[0], a.position[1] - b.position[1]);
}
