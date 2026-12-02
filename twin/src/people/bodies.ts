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
}

export type BodyStyle = 'minifig' | 'storybook';
export const BODY_STYLES: BodyStyle[] = ['minifig', 'storybook'];
