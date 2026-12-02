// Swappable avatar bodies. The people system talks to an AvatarBody only: a root to place, one skinned mesh,
// a generic Pose it interprets on its own rig. Bodies are built in code (no assets to load):
//   minifig   - toy brick figures (default, design.md 11.1)
//   storybook - the earlier rounded figures (figure.ts), kept for comparison: ?avatar=storybook
import * as THREE from 'three';

/** One pose all bodies understand. Angles in radians, lengths in meters. */
export interface Pose {
  /** Arm swing at the shoulder: + forward and up (pi/2 points the arm straight ahead). */
  armL: number;
  armR: number;
  /** Arm spread away from the body (+ outward). */
  spreadL: number;
  spreadR: number;
  /** Wrist roll about the forearm. */
  handL: number;
  handR: number;
  /** Leg swing at the hip: + forward (pi/2 sits). */
  legL: number;
  legR: number;
  /** Head turn (+ left) and nod (+ down). */
  headYaw: number;
  headNod: number;
  /** Whole-body tilt about the facing axis (dance sway) and lean forward (+). */
  sway: number;
  lean: number;
  /** Vertical offset of the whole figure (hops, sitting down onto a seat). */
  lift: number;
  /** Lying back (pi/2 flat on the back, head toward -z): the creeper under a car. */
  lie: number;
  /** 0..1 breathing phase amount (a small chest rise). */
  breath: number;
  /** 0..1 eyes closed (bodies without eyelids may ignore it). */
  blink: number;
}

export const restPose = (): Pose => ({
  armL: 0,
  armR: 0,
  spreadL: 0,
  spreadR: 0,
  handL: 0,
  handR: 0,
  legL: 0,
  legR: 0,
  headYaw: 0,
  headNod: 0,
  sway: 0,
  lean: 0,
  lift: 0,
  lie: 0,
  breath: 0,
  blink: 0,
});

export interface AvatarBody {
  /** Holds the mesh; the Avatar places and turns its parent. */
  readonly object: THREE.Object3D;
  readonly mesh: THREE.Mesh;
  readonly material: THREE.MeshStandardMaterial;
  readonly triangles: number;
  /** Standing height and the head's center height (m), for framing and the emote bubble. */
  readonly height: number;
  readonly headY: number;
  /** Hip height when standing (m): sitting lowers the figure by this much minus the seat height. */
  readonly hipY: number;
  apply(p: Pose): void;
  /** A frame in meters that moves with a part, for props (a laptop on the lap, a wrench in the hand). */
  socket(name: Socket): THREE.Object3D;
  /** The lift that sits the figure on a seat of this height (legs forward). */
  seatLift(seatY: number): number;
  /** The lift that lays the figure (lie = pi/2) on a surface of this height. */
  lieLift(surfaceY: number): number;
}

export type Socket = 'hand_l' | 'hand_r' | 'hips' | 'chest' | 'root';

/** Blend two poses (t 0 = a, 1 = b) into out. */
export function blendPose(a: Pose, b: Pose, t: number, out: Pose): Pose {
  for (const k of Object.keys(a) as (keyof Pose)[]) out[k] = a[k] + (b[k] - a[k]) * t;
  return out;
}

export type BodyStyle = 'minifig' | 'storybook';
export const BODY_STYLES: BodyStyle[] = ['minifig', 'storybook'];
