// The avatars' moves (design.md 11.4), toy-figure style: stiff swings at the shoulders and hips, a little hop
// in the walk, arms up to type or hold a controller. Each move is a pose as a function of time, so they blend
// (Avatar cross-fades poses) and stay deterministic on the twin clock.
import { restPose, type Pose } from './bodies';

export type Move =
  | 'idle'
  | 'walk'
  | 'carry_walk'
  | 'wave'
  | 'sit'
  | 'sit_chat'
  | 'laptop_sit'
  | 'laptop_stand'
  | 'type_stand'
  | 'gamepad'
  | 'watch'
  | 'nap'
  | 'creeper'
  | 'wrench'
  | 'parts'
  | 'look_up'
  | 'carry'
  | 'dance'
  | 'chat';

export type Prop = 'laptop_lap' | 'laptop_desk' | 'controller' | 'wrench' | 'creeper' | 'toolbox';

/** Props each move shows. */
export const PROPS: Record<Move, Prop[]> = {
  idle: [],
  walk: [],
  carry_walk: ['toolbox'],
  wave: [],
  sit: [],
  sit_chat: [],
  laptop_sit: ['laptop_lap'],
  laptop_stand: ['laptop_desk'],
  type_stand: [],
  gamepad: ['controller'],
  watch: [],
  nap: [],
  creeper: ['creeper', 'wrench'],
  wrench: ['wrench'],
  parts: [],
  look_up: ['toolbox'],
  carry: ['toolbox'],
  dance: [],
  chat: [],
};

/** Moves that sit (the lift comes from the seat height) or lie down. */
export const SEATED = new Set<Move>(['sit', 'sit_chat', 'laptop_sit', 'gamepad', 'watch', 'nap']);
export const LYING = new Set<Move>(['creeper']);

export interface MoveCtx {
  /** Seconds (twin clock, offset per person so the two don't move in step). */
  t: number;
  /** Walk cycle phase (strides), from the distance walked. */
  stride: number;
  /** Lift that sits the body on its seat, or lays it on the creeper. */
  seatLift: number;
  lieLift: number;
  /** Look toward the other person (radians, head yaw), for chats. */
  toward: number;
  reduceMotion: boolean;
}

const TAU = Math.PI * 2;
const sin = Math.sin;

/** The pose of a move at a moment. */
export function poseOf(move: Move, c: MoveCtx, out: Pose = restPose()): Pose {
  Object.assign(out, restPose());
  const t = c.t;
  const calm = c.reduceMotion ? 0.4 : 1;
  const breath = sin((t / 3.6) * TAU) * calm;
  out.breath = breath;
  const seated = () => {
    out.legL = out.legR = Math.PI / 2;
    out.lift = c.seatLift;
    out.armL = out.armR = 0.35;
  };
  switch (move) {
    case 'idle':
      out.lift = 0.004 * (breath * 0.5 + 0.5);
      out.headYaw = 0.14 * sin((t / 9.7) * TAU) * Math.max(0, sin((t / 23) * TAU)) * calm;
      out.headNod = 0.02 * sin((t / 5.1) * TAU) * calm;
      out.armL = out.armR = 0.04 + 0.02 * breath;
      break;
    case 'walk':
    case 'carry_walk': {
      // Stiff toy walk: legs and arms swing in opposition, a small hop at each step.
      const s = sin(c.stride * Math.PI);
      out.legL = 0.55 * s;
      out.legR = -0.55 * s;
      out.armL = -0.5 * s;
      out.armR = move === 'carry_walk' ? 0.05 : 0.5 * s;
      out.lift = 0.045 * Math.abs(s);
      out.sway = 0.04 * s;
      out.headYaw = 0.03 * s;
      break;
    }
    case 'wave':
      out.armR = 2.75;
      out.spreadR = 0.35 + 0.28 * sin(t * 9);
      out.handR = 0.4 * sin(t * 9);
      out.armL = 0.06;
      out.headNod = -0.06;
      out.lift = 0.015 * Math.abs(sin(t * 4.5));
      break;
    case 'sit':
      seated();
      out.headYaw = 0.12 * sin((t / 11) * TAU) * calm;
      break;
    case 'sit_chat':
      seated();
      out.headYaw = c.toward * 0.8 + 0.05 * sin(t * 0.7);
      out.armR = 0.7 + 0.35 * Math.max(0, sin(t * 2.2)) * calm;
      out.handR = 0.5 * sin(t * 2.2);
      out.headNod = 0.04 * sin(t * 3.1) * calm;
      break;
    case 'laptop_sit':
      seated();
      // Arms up and forward over the laptop on the lap, hands tapping in turn.
      out.armL = 1.05 + 0.05 * sin(t * 13) * calm;
      out.armR = 1.05 + 0.05 * sin(t * 13 + 2.1) * calm;
      out.spreadL = out.spreadR = -0.08;
      out.headNod = 0.22;
      out.headYaw = 0.05 * sin((t / 13) * TAU);
      break;
    case 'laptop_stand':
    case 'type_stand':
      out.armL = 1.25 + 0.05 * sin(t * 13) * calm;
      out.armR = 1.25 + 0.05 * sin(t * 13 + 2.1) * calm;
      out.spreadL = out.spreadR = -0.1;
      out.headNod = move === 'laptop_stand' ? 0.18 : 0.02;
      out.lean = 0.06;
      out.lift = 0.003 * (breath * 0.5 + 0.5);
      break;
    case 'gamepad':
      seated();
      // Arms up holding the controller together, thumbs going; leans in at the tense moments.
      out.armL = out.armR = 1.0;
      out.spreadL = out.spreadR = -0.2;
      out.handL = 0.15 * sin(t * 11);
      out.handR = 0.15 * sin(t * 9 + 1);
      out.lean = 0.08 + 0.08 * Math.max(0, sin((t / 6) * TAU)) * calm;
      out.headNod = 0.05;
      break;
    case 'watch':
      seated();
      out.lean = -0.16;
      out.headNod = -0.04;
      out.armL = out.armR = 0.25;
      break;
    case 'nap':
      seated();
      out.lean = -0.55;
      out.headNod = 0.25;
      out.headYaw = 0.35;
      out.armL = out.armR = 0.15;
      out.breath = breath * 1.6;
      break;
    case 'creeper':
      // On the creeper under the car: flat on the back, arms up at the underside, the wrench turning.
      out.lie = Math.PI / 2;
      out.lift = c.lieLift;
      out.armL = 2.6;
      out.armR = 2.5 + 0.12 * sin(t * 6) * calm;
      out.handR = 0.6 * sin(t * 6) * calm;
      out.legL = 0.05;
      out.legR = 0.15 + 0.1 * sin((t / 7) * TAU) * calm;
      break;
    case 'wrench':
      // At a wheel: leaning in, the right arm turning the wrench in short pulls.
      out.lean = 0.28;
      out.armR = 1.25 + 0.18 * sin(t * 5) * calm;
      out.handR = 0.7 * sin(t * 5) * calm;
      out.armL = 0.9;
      out.legL = 0.12;
      out.legR = -0.08;
      out.headNod = 0.15;
      break;
    case 'parts':
      // Sorting parts on the cabinet ledge: hands reaching in turn, head down.
      out.armL = 1.05 + 0.25 * Math.max(0, sin(t * 2.6)) * calm;
      out.armR = 1.05 + 0.25 * Math.max(0, sin(t * 2.6 + Math.PI)) * calm;
      out.spreadL = 0.1 * sin(t * 1.3);
      out.spreadR = 0.1 * sin(t * 1.3 + 1);
      out.handR = 0.4 * sin(t * 5.2);
      out.headNod = 0.22;
      out.headYaw = 0.12 * sin(t * 1.3);
      out.lean = 0.08;
      break;
    case 'look_up':
    case 'carry':
      // Checking a light (or the door) with the toolbox in hand.
      out.armR = 0.05;
      out.armL = move === 'look_up' ? 0.9 + 0.1 * sin(t * 1.7) : 0.05;
      out.headNod = move === 'look_up' ? -0.45 : 0;
      out.headYaw = 0.1 * sin(t * 0.8);
      out.lift = 0.003 * (breath * 0.5 + 0.5);
      break;
    case 'dance': {
      // Arms up in turn, a hop on the beat, swaying hips.
      const b = t * 2.2 * TAU * 0.5;
      out.armL = 2.3 + 0.5 * sin(b);
      out.armR = 2.3 - 0.5 * sin(b);
      out.spreadL = 0.3 + 0.2 * sin(b * 0.5);
      out.spreadR = 0.3 - 0.2 * sin(b * 0.5);
      out.legL = 0.3 * Math.max(0, sin(b));
      out.legR = 0.3 * Math.max(0, -sin(b));
      out.lift = 0.06 * Math.abs(sin(b)) * calm;
      out.sway = 0.12 * sin(b * 0.5) * calm;
      out.headYaw = 0.25 * sin(b * 0.5) * calm;
      out.headNod = -0.08;
      break;
    }
    case 'chat':
      out.headYaw = c.toward * 0.8;
      out.armR = 0.5 + 0.35 * Math.max(0, sin(t * 2.3)) * calm;
      out.handR = 0.5 * sin(t * 2.3);
      out.armL = 0.08;
      out.lift = 0.004 * (breath * 0.5 + 0.5);
      break;
  }
  return out;
}
