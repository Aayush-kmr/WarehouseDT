// The people in the twin (design.md 11): the brain picks activities, the avatars walk there along the path graph
// and act them out; arrivals, departures and the garage greeting are short sequences of steps. Everything runs on
// the twin clock (the brain's clock can run faster for the sped-up clips).
import * as THREE from 'three';
import type { Layout } from '../types';
import { clock } from '../clock';
import { Avatar, AVATAR_IDS, type AvatarId } from './avatars';
import type { BodyStyle } from './bodies';
import { Brain, type PeopleFile, type Plan, type PresenceIn, type SpotDef, type World } from './brain';
import { glyphFor, HudLayer, PersonHud } from './hud';
import type { Move } from './moves';
import { PathGraph, type XZ } from './paths';

export interface PeopleEnv {
  layout: Layout;
  file: PeopleFile;
  personActivity(id: string, activity: string, spot: string, withId?: string): void;
  reduceMotion(): boolean;
}

const WALK_SPEED = 1.15; // m/s, relaxed
const STRIDE = 0.55; // m per step
const TURN = 7; // rad/s
const AWAY_OPACITY = 0.4;

type Step =
  | { kind: 'walk'; path: XZ[]; carry?: boolean }
  | { kind: 'move'; move: Move; seconds: number; face?: XZ }
  | { kind: 'fade'; to: number; seconds: number; away?: number }
  | { kind: 'teleport'; at: XZ; face: XZ }
  | { kind: 'act' }
  | { kind: 'away' };

interface Runtime {
  id: AvatarId;
  avatar: Avatar;
  hud: PersonHud;
  home: SpotDef;
  here: boolean;
  plan?: Plan;
  steps: Step[];
  step?: Step;
  stepT0: number;
  /** Walk state. */
  leg: number;
  along: number;
  stride: number;
  /** Fade state. */
  opacity: number;
  awayLook: number;
  fadeFrom: number;
  awayFrom: number;
  heading: number;
  targetHeading: number;
  pos: XZ;
  acting: boolean;
  /** Between showing up at the door and starting the first plan. */
  arriving: boolean;
  handyNext: number;
  handyIdx: number;
}

export class People {
  readonly root = new THREE.Group();
  readonly brain: Brain;
  readonly graph: PathGraph;
  readonly avatars: Avatar[];
  readonly hud: HudLayer;
  private rt = new Map<AvatarId, Runtime>();
  /** The brain's clock runs this many times faster than the twin's (the sped-up day clip). */
  timeScale = 1;
  brainNow = 0;
  private lastNow = NaN;

  constructor(
    private env: PeopleEnv,
    style: BodyStyle = 'minifig',
  ) {
    this.root.name = 'people';
    this.brain = new Brain(env.file, 11);
    this.graph = new PathGraph(env.layout, env.file.spots);
    this.avatars = AVATAR_IDS.map((id) => new Avatar(id, style));
    // Markers and bubbles for everyone: one mesh, one draw call.
    this.hud = new HudLayer(this.avatars.length * 2);
    this.root.add(this.hud.mesh);
    for (const [slot, a] of this.avatars.entries()) {
      const def = env.file.people.find((p) => p.id === a.id)!;
      const home = this.spot(def.home_spot)!;
      const hud = new PersonHud(this.hud, slot, a.root, def.name, def.marker_color ?? '#ffffff', a.body.height + 0.08);
      this.root.add(a.root);
      const r: Runtime = {
        id: a.id,
        avatar: a,
        hud,
        home,
        here: false,
        steps: [],
        stepT0: 0,
        leg: 0,
        along: 0,
        stride: 0,
        opacity: 1,
        awayLook: 0,
        fadeFrom: 1,
        awayFrom: 0,
        heading: 0,
        targetHeading: 0,
        pos: [...home.position] as XZ,
        acting: false,
        arriving: false,
        handyNext: 0,
        handyIdx: 0,
      };
      this.rt.set(a.id, r);
      this.restAway(r, 0);
    }
  }

  spot(id: string): SpotDef | undefined {
    return this.env.file.spots.find((s) => s.id === id);
  }

  // --- Inputs ---------------------------------------------------------------------------------------------

  /** Bridge 1.4 `people`. */
  setPresence(list: PresenceIn[], now = clock.now): void {
    this.brain.setPresence(list);
    for (const r of this.rt.values()) {
      const here = this.brain.isHere(r.id);
      if (here === r.here) continue;
      r.here = here;
      if (here) this.arrive(r, now);
      else this.leave(r, now);
    }
    clock.wake();
  }

  setWorld(w: World): void {
    this.brain.setWorld(w);
  }

  /** The garage started opening: whoever is nearest walks toward the door and waves. */
  garageOpening(now = clock.now): void {
    const pos = new Map([...this.rt.values()].filter((r) => r.here && r.acting).map((r) => [r.id as string, r.pos] as [string, [number, number]]));
    const id = this.brain.nearest(pos, this.spot('garage_door')!.position);
    const r = id ? this.rt.get(id as AvatarId) : undefined;
    if (!r) return;
    const door = this.spot('garage_door')!;
    const greet: Step[] = [...this.walkTo(door.position, door.facing ?? [0, 1], false, r.pos), { kind: 'move', move: 'wave', seconds: 3, face: [0, -1] }];
    r.steps = [...greet, ...this.toPlan(r, this.endOfSteps(r.pos, greet))];
    this.next(r, now);
    clock.wake();
  }

  // --- Sequences ------------------------------------------------------------------------------------------

  private restAway(r: Runtime, now: number): void {
    const h = r.home;
    r.steps = [];
    r.step = undefined;
    r.plan = undefined;
    r.acting = false;
    r.pos = [...h.position] as XZ;
    r.heading = r.targetHeading = headingOf(h.facing ?? [0, -1]);
    r.opacity = r.fadeFrom = AWAY_OPACITY;
    r.awayLook = r.awayFrom = 1;
    r.avatar.play(h.id.startsWith('couch') ? 'sit' : 'idle', now, true);
    r.hud.set('away', undefined, now, true);
    this.placeAvatar(r);
  }

  private arrive(r: Runtime, now: number): void {
    const door = this.spot('garage_door')!;
    r.steps = [
      { kind: 'fade', to: 0, seconds: 0.35 },
      { kind: 'teleport', at: [...door.position] as XZ, face: door.facing ?? [0, 1] },
      { kind: 'fade', to: 1, seconds: 0.7, away: 0 },
      { kind: 'move', move: 'wave', seconds: 2.2 },
      { kind: 'act' },
    ];
    r.plan = undefined;
    r.acting = false;
    r.arriving = true;
    this.next(r, now);
  }

  private leave(r: Runtime, now: number): void {
    const door = this.spot('garage_door')!;
    r.arriving = false;
    r.steps = [
      ...this.walkTo(door.position, [0, -1], false, r.pos),
      { kind: 'move', move: 'wave', seconds: 1.6, face: [0, -1] },
      { kind: 'fade', to: 0, seconds: 0.7 },
      { kind: 'away' },
    ];
    r.acting = false;
    this.next(r, now);
  }

  /** Steps that walk from a point to a spot or point, then turn to face a direction. */
  private walkTo(to: XZ | string, face: XZ, carry: boolean, from: XZ): Step[] {
    const start = from;
    const path = this.graph.route(start, to);
    const end = path[path.length - 1];
    if (this.env.reduceMotion()) {
      // Reduce Motion: no walking, a quick fade between spots.
      return [
        { kind: 'fade', to: 0, seconds: 0.25 },
        { kind: 'teleport', at: end, face },
        { kind: 'fade', to: 1, seconds: 0.25 },
      ];
    }
    return [
      { kind: 'walk', path, carry },
      { kind: 'move', move: carry ? 'carry' : 'idle', seconds: 0.3, face },
    ];
  }

  /** Where the avatar will be after some steps (walks and teleports), starting from a point. */
  private endOfSteps(from: XZ, steps: Step[]): XZ {
    let p = from;
    for (const s of steps) {
      if (s.kind === 'walk') p = s.path[s.path.length - 1];
      if (s.kind === 'teleport') p = s.at;
    }
    return p;
  }

  /** Steps that take the avatar from a point to its plan and start it. */
  private toPlan(r: Runtime, from: XZ): Step[] {
    const t = this.target(r);
    if (!t) return [];
    return [...this.walkTo(t.to, t.face, false, from), { kind: 'act' }];
  }

  /** Where and how a plan is done: a spot, or a point near one (a wheel, beside a friend's car job). */
  private target(r: Runtime): { to: XZ | string; face: XZ; move: Move } | undefined {
    const p = r.plan;
    if (!p) return undefined;
    const spot = this.spot(p.spot);
    if (!spot) return undefined;
    const f = spot.facing ?? [0, 1];
    switch (p.variant) {
      case 'creeper':
        // Lie down with the head under the car: face away from it (the body lies back toward the car).
        return { to: p.spot, face: [-f[0], -f[1]], move: 'creeper' };
      case 'wrench': {
        // At a wheel: along the car's length (cars park along z), front or back by the plan.
        const sgn = Math.floor(p.since) % 2 ? 1 : -1;
        const at: XZ = [spot.position[0], spot.position[1] + sgn * 1.45];
        return { to: this.graph.free(at) ? at : p.spot, face: f, move: 'wrench' };
      }
      case 'watch_work': {
        // Next to the other person's car job, looking at it.
        const side: XZ = [-f[1], f[0]];
        for (const k of [1.2, -1.2, 1.7, -1.7]) {
          const at: XZ = [spot.position[0] + side[0] * k - f[0] * 0.3, spot.position[1] + side[1] * k - f[1] * 0.3];
          if (this.graph.free(at)) return { to: at, face: [spot.position[0] - at[0], spot.position[1] - at[1]], move: 'chat' };
        }
        return { to: p.spot, face: f, move: 'chat' };
      }
      default:
        return { to: p.spot, face: f, move: variantMove(p.variant) };
    }
  }

  private next(r: Runtime, now: number): void {
    r.step = r.steps.shift();
    r.stepT0 = now;
    const s = r.step;
    if (!s) return;
    r.fadeFrom = r.opacity;
    r.awayFrom = r.awayLook;
    switch (s.kind) {
      case 'walk':
        r.leg = 0;
        r.along = 0;
        r.acting = false;
        r.avatar.play(s.carry ? 'carry_walk' : 'walk', now);
        break;
      case 'move':
        r.avatar.play(s.move, now);
        if (s.face) r.targetHeading = headingOf(s.face);
        break;
      case 'teleport':
        r.pos = [...s.at] as XZ;
        r.heading = r.targetHeading = headingOf(s.face);
        r.avatar.play('idle', now, true);
        this.placeAvatar(r);
        this.next(r, now);
        break;
      case 'act':
        r.arriving = false;
        this.startPlan(r, now);
        this.next(r, now); // anything queued after it (usually nothing: the avatar keeps acting)
        break;
      case 'away':
        this.restAway(r, now);
        r.opacity = 0;
        r.steps = [{ kind: 'fade', to: AWAY_OPACITY, seconds: 0.6, away: 1 }];
        this.next(r, now);
        break;
    }
  }

  /** Start doing the plan (the avatar is at its place). */
  private startPlan(r: Runtime, now: number): void {
    const t = this.target(r);
    if (!r.plan || !t) {
      r.avatar.play('idle', now);
      r.acting = true;
      return;
    }
    r.acting = true;
    r.targetHeading = headingOf(t.face);
    r.avatar.play(t.move, now);
    r.hud.set(glyphFor(r.plan.activity, !!r.plan.with), r.plan.title, now);
    if (r.plan.variant === 'handy') r.handyNext = now + 4 + (r.avatar.seed % 3);
  }

  // --- Per frame ------------------------------------------------------------------------------------------

  /** Manual mode (look test turnarounds): avatars stay where they were put, idle, no brain. */
  manual = false;

  update(now: number): void {
    if (this.manual) {
      for (const r of this.rt.values()) {
        r.avatar.update(now);
        r.avatar.setLook(1, 0);
        r.hud.update(now, 0, false);
      }
      return;
    }
    const dt = Number.isFinite(this.lastNow) ? Math.min(1, Math.max(0, now - this.lastNow)) : 0;
    this.lastNow = now;
    this.brainNow += dt * this.timeScale;
    // Plans.
    for (const c of this.brain.update(this.brainNow)) {
      const r = this.rt.get(c.id as AvatarId);
      if (!r) continue;
      const prev = r.plan;
      r.plan = c.plan;
      if (!c.plan || !r.here) continue;
      this.env.personActivity(c.id, c.plan.activity, c.plan.spot, c.plan.with);
      // Same place and move (only who it's with changed): keep going, refresh the bubble.
      if (prev && prev.spot === c.plan.spot && prev.variant === c.plan.variant && r.acting) {
        r.hud.set(glyphFor(c.plan.activity, !!c.plan.with), c.plan.title, now);
        continue;
      }
      // Arriving: the walk to the plan starts from the door, after the wave.
      if (r.arriving) {
        const i = r.steps.findIndex((s) => s.kind === 'act');
        if (i >= 0) {
          const before = r.steps.slice(0, i);
          const from = this.endOfSteps(r.step?.kind === 'teleport' ? r.step.at : r.pos, before);
          r.steps.splice(i, 1, ...this.toPlan(r, from));
          continue;
        }
      }
      // Otherwise stop what they're doing and walk over from here.
      r.arriving = false;
      r.steps = this.toPlan(r, r.pos);
      r.acting = false;
      this.next(r, now);
    }
    const others = [...this.rt.values()];
    for (const r of this.rt.values()) {
      this.advance(r, now, dt);
      // Look toward the other person (chats on the couch, watching a car job).
      const o = others.find((x) => x !== r && x.here);
      r.avatar.ctx.toward = o ? THREE.MathUtils.clamp(wrapAngle(Math.atan2(o.pos[0] - r.pos[0], -(o.pos[1] - r.pos[1])) - r.heading), -0.9, 0.9) : 0;
      r.avatar.ctx.reduceMotion = this.env.reduceMotion();
      r.avatar.update(r.here || r.step ? now : 0);
      r.avatar.setLook(r.opacity, r.awayLook);
      r.hud.update(now, r.opacity, r.opacity > 0.01);
    }
  }

  private advance(r: Runtime, now: number, dt: number): void {
    const s = r.step;
    const t = now - r.stepT0;
    // Turn toward the target heading.
    const dh = wrapAngle(r.targetHeading - r.heading);
    r.heading += Math.sign(dh) * Math.min(Math.abs(dh), TURN * dt);
    if (s?.kind === 'walk') {
      // Time-lapse (the brain sped up): walk faster too, up to 3x, so the day isn't all walking.
      let move = WALK_SPEED * Math.min(3, Math.max(1, this.timeScale / 20)) * dt;
      while (move > 0 && r.leg < s.path.length - 1) {
        const a = s.path[r.leg];
        const b = s.path[r.leg + 1];
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const left = len - r.along;
        r.targetHeading = Math.atan2(b[0] - a[0], -(b[1] - a[1]));
        if (move < left) {
          r.along += move;
          r.stride += move / STRIDE;
          move = 0;
        } else {
          move -= left;
          r.stride += left / STRIDE;
          r.leg++;
          r.along = 0;
        }
      }
      const a = s.path[r.leg];
      const b = s.path[Math.min(r.leg + 1, s.path.length - 1)];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const k = r.leg >= s.path.length - 1 ? 0 : r.along / len;
      r.pos = [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
      r.avatar.ctx.stride = r.stride;
      if (r.leg >= s.path.length - 1) this.next(r, now);
    } else if (s?.kind === 'move') {
      if (t >= s.seconds) this.next(r, now);
    } else if (s?.kind === 'fade') {
      const k = Math.min(1, t / s.seconds);
      r.opacity = r.fadeFrom + (s.to - r.fadeFrom) * k;
      if (s.away !== undefined) r.awayLook = r.awayFrom + (s.away - r.awayFrom) * k;
      if (k >= 1) this.next(r, now);
    } else if (!s && r.acting && r.plan?.variant === 'handy' && now >= r.handyNext) {
      // Being handy: stroll with the toolbox between the wander spot, the lights and the door, look things over.
      const stops = this.handyStops();
      r.handyIdx = (r.handyIdx + 1) % stops.length;
      const [to, face] = stops[r.handyIdx];
      r.steps = [...this.walkTo(to, face, true, r.pos), { kind: 'move', move: 'look_up', seconds: 4.5, face }, { kind: 'act' }];
      r.acting = false;
      this.next(r, now);
    }
    this.placeAvatar(r);
  }

  private handyStops(): [XZ, XZ][] {
    const out: [XZ, XZ][] = [];
    const w = this.spot('wander');
    if (w) out.push([[...w.position] as XZ, w.facing ?? [0, 1]]);
    for (const p of [
      [3.6, 7.0],
      [9.6, 11.0],
      [6.6, 15.5],
    ] as XZ[])
      if (this.graph.free(p)) out.push([p, [0, 1]]);
    const door = this.spot('garage_door');
    if (door) out.push([[door.position[0] + 1.2, door.position[1] + 0.3], [0, -1]]);
    return out;
  }

  private placeAvatar(r: Runtime): void {
    r.avatar.root.position.set(r.pos[0], 0, -r.pos[1]);
    r.avatar.root.rotation.set(0, r.heading, 0);
  }

  /** Start over (shots and clips): everyone away at home, a fresh brain on its own clock. */
  reset(now: number): void {
    this.brain.reset(11);
    this.brainNow = 0;
    this.lastNow = NaN;
    this.timeScale = 1;
    for (const r of this.rt.values()) {
      r.here = false;
      this.restAway(r, now);
    }
  }

  /** Something is moving (someone is here, a fade, a bubble popping). */
  busy(now: number): boolean {
    for (const r of this.rt.values()) if (r.here || r.step || r.hud.busy(now) || r.avatar.blending(now)) return true;
    return false;
  }

  // --- Picking and selection --------------------------------------------------------------------------------

  /** The avatar under a ray (a simple capsule around each figure). */
  pick(ray: THREE.Ray): AvatarId | undefined {
    let best: AvatarId | undefined;
    let bestD = Infinity;
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const onRay = new THREE.Vector3();
    for (const r of this.rt.values()) {
      if (r.opacity < 0.05) continue;
      const h = r.avatar.body.height;
      const lying = r.avatar.move === 'creeper';
      r.avatar.root.getWorldPosition(a);
      b.copy(a);
      if (lying) {
        const dir = new THREE.Vector3(Math.sin(r.heading), 0, Math.cos(r.heading)).multiplyScalar(-h * 0.8);
        a.y = b.y = 0.25;
        b.add(dir);
      } else {
        a.y += 0.2;
        b.y += h - 0.15;
      }
      const d2 = ray.distanceSqToSegment(a, b, onRay);
      if (d2 < 0.36 * 0.36) {
        const along = onRay.distanceTo(ray.origin);
        if (along < bestD) {
          bestD = along;
          best = r.id;
        }
      }
    }
    return best;
  }

  select(id: string | null): void {
    for (const r of this.rt.values()) r.hud.selected = r.id === id;
    clock.wake();
  }

  // --- Debug (shots, clips, tests) --------------------------------------------------------------------------

  /** Where everyone is and what they're doing. */
  state(): Record<string, unknown>[] {
    return [...this.rt.values()].map((r) => ({
      id: r.id,
      here: r.here,
      activity: r.plan?.activity,
      spot: r.plan?.spot,
      variant: r.plan?.variant,
      with: r.plan?.with,
      move: r.avatar.move,
      step: r.step?.kind,
      acting: r.acting,
      position: [Math.round(r.pos[0] * 100) / 100, Math.round(r.pos[1] * 100) / 100],
      opacity: Math.round(r.opacity * 100) / 100,
    }));
  }

  /** Skip walks and fades: everyone at their plan now (shots). */
  settle(now: number): void {
    for (let i = 0; i < 400; i++) {
      let moving = false;
      for (const r of this.rt.values()) {
        if (r.step?.kind === 'walk') {
          r.pos = r.step.path[r.step.path.length - 1];
          this.next(r, now);
          moving = true;
        } else if (r.step) {
          r.stepT0 = -1e9;
          this.advance(r, now, 0);
          moving = true;
        }
      }
      if (!moving) break;
    }
    for (const r of this.rt.values()) {
      r.heading = r.targetHeading;
      r.hud.set(r.here && r.plan ? glyphFor(r.plan.activity, !!r.plan.with) : 'away', r.plan?.title, now, true);
      r.avatar.play(r.avatar.move, now, true);
      this.placeAvatar(r);
    }
  }
}

function variantMove(v: Plan['variant']): Move {
  switch (v) {
    case 'handy':
      return 'look_up';
    case 'watch_work':
      return 'chat';
    default:
      return v as Move;
  }
}

/** Layout direction [fx, fz] to the avatar's yaw. */
const headingOf = (f: XZ): number => Math.atan2(f[0], -f[1]);
const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
