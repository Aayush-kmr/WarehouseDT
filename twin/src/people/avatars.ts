// Avatars (design.md 11.1, 11.4): a swappable body (bodies.ts) posed procedurally on the twin clock, so shots
// and clips are deterministic. The default body is the toy brick figure (minifig.ts); ?avatar=storybook brings
// back the rounded figures (figure.ts).
import * as THREE from 'three';
import { P } from '../scene/coords';
import { blendPose, restPose, type AvatarBody, type BodyStyle, type Pose, type Socket } from './bodies';
import { poseOf, PROPS, type Move, type MoveCtx } from './moves';
import { PropSet } from './props';
import { buildMinifig, type MinifigLook } from './minifig';
import { buildFigure, type FigureLook } from './figure';

export const AVATAR_IDS = ['aayush', 'sid'] as const;
export type AvatarId = (typeof AVATAR_IDS)[number];

/** Toy brick figures, from contracts/people.json and the reference photos (sRGB colors). */
export const MINIFIG_LOOKS: Record<AvatarId, MinifigLook> = {
  aayush: {
    height: 1.42,
    skin: '#d9a07c',
    hair: { kind: 'swept', color: '#2b201b' },
    face: { glasses: '#1a1411', beard: '#2f231d', brows: '#2b201b' },
    torso: {
      kind: 'quarter_zip',
      color: '#a7a9ae',
      trim: '#919398',
      inner: '#f4f1ea',
      pull: '#c09160',
    },
    pants: '#35373e',
    shoes: { color: '#f2f0eb', sole: '#d9d4ca', print: true },
  },
  sid: {
    height: 1.35,
    skin: '#ad694b',
    hair: { kind: 'curly', color: '#231a16' },
    face: { brows: '#231a16' },
    torso: {
      kind: 'overshirt',
      color: '#26272c',
      trim: '#1c1d21',
      inner: '#5d1f2b',
      chain: '#e3e6ea',
    },
    pants: '#2c3039',
    shoes: { color: '#1f2024', sole: '#d9d6cf', print: false },
  },
};

/** The earlier storybook figures (kept selectable). */
export const STORYBOOK_LOOKS: Record<AvatarId, FigureLook> = {
  aayush: {
    height: 1.42,
    skin: '#d9a585',
    cheeks: '#ec9a8c',
    hair: { kind: 'swept', color: '#2a1f1a' },
    beard: '#2e221c',
    glasses: '#1c1512',
    top: {
      kind: 'quarter_zip',
      color: '#a9abb0',
      trim: '#93959b',
      inner: '#f4f1ea',
      zip: '#6b4a33',
    },
    pants: '#34363d',
    shoes: ['#f3f1ec', '#e2ddd3'],
    watch: 'r',
  },
  sid: {
    height: 1.34,
    skin: '#ac6c50',
    cheeks: '#c06a5e',
    hair: { kind: 'curly', color: '#221915' },
    top: {
      kind: 'overshirt',
      color: '#26272c',
      trim: '#1b1c20',
      inner: '#5c1f2a',
    },
    pants: '#2c3039',
    shoes: ['#2a2b30', '#d9d6cf'],
    chain: '#e3e6ea',
  },
};

/** Build a body of the given style. New styles plug in here. */
export function createBody(style: BodyStyle, id: AvatarId): AvatarBody {
  if (style === 'storybook') return storybookBody(STORYBOOK_LOOKS[id]);
  return buildMinifig(MINIFIG_LOOKS[id]);
}

function storybookBody(look: FigureLook): AvatarBody {
  const f = buildFigure(look);
  const { bones, rest, p: pr } = f;
  const object = new THREE.Group();
  object.add(f.mesh);
  const sockets = new Map<Socket, THREE.Object3D>();
  for (const [name, bone] of [
    ['hand_l', 'hand_l'],
    ['hand_r', 'hand_r'],
    ['hips', 'hips'],
    ['chest', 'chest'],
    ['root', 'root'],
  ] as const) {
    const o = new THREE.Object3D();
    bones[bone].add(o);
    if (name.startsWith('hand')) o.position.set(0, -0.04 * pr.H, 0);
    sockets.set(name, o);
  }
  return {
    socket: (name: Socket) => sockets.get(name)!,
    seatLift: (seatY: number) => seatY + pr.legR - pr.hipY,
    lieLift: (surfaceY: number) => surfaceY + pr.torso.rz,
    object,
    mesh: f.mesh,
    material: f.mesh.material as THREE.MeshStandardMaterial,
    triangles: f.triangles,
    height: pr.H,
    headY: pr.headC.y,
    hipY: pr.hipY,
    apply(p: Pose) {
      bones.root.position.set(0, p.lift, 0);
      bones.root.rotation.set(-p.lie, 0, p.sway);
      bones.chest.rotation.set(p.lean, 0, 0);
      bones.chest.scale.set(1 + 0.012 * p.breath, 1 + 0.02 * p.breath, 1 + 0.012 * p.breath);
      bones.head.position.copy(rest.head).sub(rest.chest);
      bones.head.position.y += 0.006 * pr.H * p.breath;
      bones.head.rotation.set(p.headNod, p.headYaw, 0);
      bones.arm_l.rotation.set(-p.armL, 0, 0.04 + p.spreadL);
      bones.arm_r.rotation.set(-p.armR, 0, -0.04 - p.spreadR);
      bones.hand_l.rotation.set(0, p.handL, 0);
      bones.hand_r.rotation.set(0, -p.handR, 0);
      bones.leg_l.rotation.set(-p.legL, 0, 0);
      bones.leg_r.rotation.set(-p.legR, 0, 0);
      bones.eyes.scale.y = 1 - 0.9 * p.blink;
    },
  };
}

/** Yaw (about +y) that turns a model (facing +z) toward a layout direction [fx, fz]. */
export const yawOf = (fx: number, fz: number): number => Math.atan2(fx, -fz);

/** Small deterministic hash in [0, 1). */
const hash = (n: number): number => {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};

const BLEND_S = 0.35;

export class Avatar {
  readonly root = new THREE.Group();
  readonly body: AvatarBody;
  readonly props: PropSet;
  readonly seed: number;
  move: Move = 'idle';
  private prevMove: Move = 'idle';
  private moveT0 = -1e9;
  private readonly a = restPose();
  private readonly b = restPose();
  private readonly pose = restPose();
  /** Move context the controller keeps current (stride, seat and lie heights, where the other person is). */
  readonly ctx: MoveCtx = { t: 0, stride: 0, seatLift: 0, lieLift: 0, toward: 0, reduceMotion: false };
  /** Away look: faded (opacity) and desaturated. */
  readonly away = { value: 0 };
  private opacity = 1;

  constructor(
    readonly id: AvatarId,
    readonly style: BodyStyle = 'minifig',
  ) {
    this.root.name = `person_${id}`;
    this.body = createBody(style, id);
    this.body.mesh.name = `avatar_${id}`;
    this.root.add(this.body.object);
    selfLight(this.body.material, this.away);
    this.body.material.userData.fades = true; // compiled both ways at load (Renderer.compile)
    this.props = new PropSet((s) => this.body.socket(s));
    this.seed = id === 'aayush' ? 1.3 : 4.7;
    this.ctx.seatLift = this.body.seatLift(0.44);
    this.ctx.lieLift = this.body.lieLift(0.12);
  }

  get mesh(): THREE.Mesh {
    return this.body.mesh;
  }
  get materials(): THREE.MeshStandardMaterial[] {
    return [this.body.material];
  }
  get triangles(): number {
    return this.body.triangles;
  }
  get clipName(): Move {
    return this.move;
  }

  /** Cross-fade to a move. */
  play(move: Move, now = 0, instant = false): void {
    if (move === this.move) return;
    this.prevMove = this.move;
    this.move = move;
    this.moveT0 = instant ? -1e9 : now;
  }

  /** True while a cross-fade runs. */
  blending(now: number): boolean {
    return now - this.moveT0 < BLEND_S;
  }

  /** Pose for clock time `now`. */
  update(now: number): void {
    this.ctx.t = now + this.seed * 10;
    const k = Math.min(1, Math.max(0, (now - this.moveT0) / BLEND_S));
    const e = k * k * (3 - 2 * k);
    poseOf(this.move, this.ctx, this.b);
    if (e < 1) blendPose(poseOf(this.prevMove, this.ctx, this.a), this.b, e, this.pose);
    else Object.assign(this.pose, this.b);
    // Blinks (bodies with eyelids), eyes shut while napping.
    this.pose.blink = this.move === 'nap' ? 1 : blink(this.ctx.t, this.seed);
    this.body.apply(this.pose);
    this.props.show(PROPS[e < 0.5 ? this.prevMove : this.move]);
  }

  /** Fade (0..1) and the away look (0..1). */
  setLook(opacity: number, away: number): void {
    this.away.value = away;
    if (Math.abs(opacity - this.opacity) < 1e-4) return;
    this.opacity = opacity;
    const m = this.body.material;
    const transparent = opacity < 0.999;
    if (m.transparent !== transparent) {
      m.transparent = transparent;
      m.needsUpdate = true;
    }
    m.opacity = opacity;
    m.depthWrite = true; // one mesh: keep its own faces sorted by depth even when faded
    this.root.visible = opacity > 0.002;
  }

  /** Stand at layout [x, z] facing layout direction [fx, fz]. */
  place(x: number, z: number, fx: number, fz: number, y = 0): void {
    this.root.position.copy(P(x, y, z));
    this.root.rotation.set(0, yawOf(fx, fz), 0);
  }

  /** Layout [x, z] of the avatar. */
  get xz(): [number, number] {
    return [this.root.position.x, -this.root.position.z];
  }
}

/** 0..1 eyelid closure: a quick blink every 2.5 to 6 seconds (sometimes a double blink). */
function blink(t: number, seed: number): number {
  const slot = 4.2;
  const k = Math.floor(t / slot);
  const at = k * slot + 0.5 + hash(k + seed * 31) * (slot - 1);
  const pulse = (dt: number) => (dt >= 0 && dt < 0.16 ? Math.sin((dt / 0.16) * Math.PI) : 0);
  const double = hash(k * 7 + seed) > 0.8 ? pulse(t - at - 0.26) : 0;
  return Math.max(pulse(t - at), double);
}

/** Neutral self-light on top of the scene light: a share of the surface color is added back as emission, so
 * the figures read true to color at phone scale in the warm, dim corners. `away` desaturates and dims (11.2). */
export const AVATAR_SELF_LIGHT = { value: 0.16 };

function selfLight(mat: THREE.MeshStandardMaterial, away: { value: number }): void {
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (shader, renderer) => {
    prev.call(mat, shader, renderer);
    shader.uniforms.uSelfLight = AVATAR_SELF_LIGHT;
    shader.uniforms.uAway = away;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uSelfLight;\nuniform float uAway;')
      .replace(
        '#include <color_fragment>',
        '#include <color_fragment>\ndiffuseColor.rgb = mix(diffuseColor.rgb, vec3(dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722))) * 1.05, uAway * 0.85);',
      )
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * uSelfLight;');
  };
  const key = mat.customProgramCacheKey();
  mat.customProgramCacheKey = () => `${key}|selfLight`;
}
