// Avatars (design.md 11.1, 11.4): a swappable body (bodies.ts) posed procedurally on the twin clock, so shots
// and clips are deterministic. The default body is the toy brick figure (minifig.ts); ?avatar=storybook brings
// back the rounded figures (figure.ts).
import * as THREE from 'three';
import { P } from '../scene/coords';
import { restPose, type AvatarBody, type BodyStyle, type Pose } from './bodies';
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
  return {
    object,
    mesh: f.mesh,
    material: f.mesh.material as THREE.MeshStandardMaterial,
    triangles: f.triangles,
    height: pr.H,
    headY: pr.headC.y,
    hipY: pr.hipY,
    apply(p: Pose) {
      bones.root.position.set(0, p.lift, 0);
      bones.root.rotation.set(0, 0, p.sway);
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

export class Avatar {
  readonly root = new THREE.Group();
  readonly body: AvatarBody;
  clipName = 'idle';
  private readonly seed: number;
  private readonly pose = restPose();

  constructor(
    readonly id: AvatarId,
    readonly style: BodyStyle = 'minifig',
  ) {
    this.root.name = `person_${id}`;
    this.body = createBody(style, id);
    this.body.mesh.name = `avatar_${id}`;
    this.root.add(this.body.object);
    selfLight(this.body.material);
    this.seed = id === 'aayush' ? 1.3 : 4.7;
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

  /** Switch the procedural animation (only `idle` until the Round 6 animation step). */
  play(name: string): void {
    this.clipName = name;
  }

  /** Pose for clock time `now`. */
  update(now: number): void {
    const t = now + this.seed * 10;
    const p = this.pose;
    Object.assign(p, restPose());
    // Idle: a gentle breathing bob, a slow look around, arms resting, an occasional blink.
    const breath = Math.sin((t / 3.6) * Math.PI * 2);
    p.breath = breath;
    p.lift = 0.004 * (breath * 0.5 + 0.5);
    p.headYaw = 0.12 * Math.sin((t / 9.7) * Math.PI * 2) * Math.max(0, Math.sin((t / 23) * Math.PI * 2));
    p.headNod = 0.02 * Math.sin((t / 5.1) * Math.PI * 2);
    p.armL = 0.04 + 0.02 * breath;
    p.armR = 0.04 + 0.02 * breath;
    p.blink = blink(t, this.seed);
    this.body.apply(p);
  }

  /** Stand at layout [x, z] facing layout direction [fx, fz]. */
  place(x: number, z: number, fx: number, fz: number, y = 0): void {
    this.root.position.copy(P(x, y, z));
    this.root.rotation.set(0, yawOf(fx, fz), 0);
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
 * the figures read true to color at phone scale in the warm, dim corners. */
export const AVATAR_SELF_LIGHT = { value: 0.16 };

function selfLight(mat: THREE.MeshStandardMaterial): void {
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (shader, renderer) => {
    prev.call(mat, shader, renderer);
    shader.uniforms.uSelfLight = AVATAR_SELF_LIGHT;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uSelfLight;')
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * uSelfLight;',
      );
  };
  const key = mat.customProgramCacheKey();
  mat.customProgramCacheKey = () => `${key}|selfLight`;
}
