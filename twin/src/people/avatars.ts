// Avatars (design.md 11.1, 11.4): the storybook figures from figure.ts, posed procedurally on the twin clock
// (deterministic for shots and clips).
import * as THREE from 'three';
import { P } from '../scene/coords';
import { buildFigure, type BoneName, type Figure, type FigureLook } from './figure';

export const AVATAR_IDS = ['aayush', 'sid'] as const;
export type AvatarId = (typeof AVATAR_IDS)[number];

/** Looks from contracts/people.json and the reference photos (colors are sRGB). */
export const LOOKS: Record<AvatarId, FigureLook> = {
  aayush: {
    height: 1.42,
    skin: '#d9a585',
    cheeks: '#ec9a8c',
    hair: { kind: 'swept', color: '#2a1f1a' },
    beard: '#2e221c',
    glasses: '#1c1512',
    top: { kind: 'quarter_zip', color: '#a9abb0', trim: '#93959b', inner: '#f4f1ea', zip: '#6b4a33' },
    pants: '#34363d',
    shoes: ['#f3f1ec', '#e2ddd3'],
    watch: 'r',
  },
  sid: {
    height: 1.34,
    skin: '#ac6c50',
    cheeks: '#c06a5e',
    hair: { kind: 'curly', color: '#221915' },
    top: { kind: 'overshirt', color: '#26272c', trim: '#1b1c20', inner: '#5c1f2a' },
    pants: '#2c3039',
    shoes: ['#2a2b30', '#d9d6cf'],
    chain: '#e3e6ea',
  },
};

/** Yaw (about +y) that turns a model (facing +z) toward a layout direction [fx, fz]. */
export const yawOf = (fx: number, fz: number): number => Math.atan2(fx, -fz);

/** Small deterministic hash in [0, 1). */
const hash = (n: number): number => {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};

export class Avatar {
  readonly root = new THREE.Group();
  readonly figure: Figure;
  readonly mesh: THREE.SkinnedMesh;
  readonly materials: THREE.MeshStandardMaterial[];
  clipName = 'idle';
  private readonly seed: number;

  constructor(readonly id: AvatarId) {
    this.root.name = `person_${id}`;
    this.figure = buildFigure(LOOKS[id]);
    this.mesh = this.figure.mesh;
    this.mesh.name = `avatar_${id}`;
    this.root.add(this.mesh);
    const mat = this.mesh.material as THREE.MeshStandardMaterial;
    selfLight(mat);
    this.materials = [mat];
    this.seed = id === 'aayush' ? 1.3 : 4.7;
  }

  get triangles(): number {
    return this.figure.triangles;
  }

  /** Switch the procedural animation (only `idle` until the Round 6 animation step). */
  play(name: string): void {
    this.clipName = name;
  }

  /** Pose the rig for clock time `now`. */
  update(now: number): void {
    const { bones, rest, p } = this.figure;
    const t = now + this.seed * 10;
    for (const name of Object.keys(bones) as BoneName[]) {
      bones[name].rotation.set(0, 0, 0);
      bones[name].scale.set(1, 1, 1);
    }
    bones.head.position.copy(rest.head).sub(rest.chest);
    // Idle: a gentle breathing bob (about every 3.6 s), the arms swaying with it, and an occasional blink.
    const breath = Math.sin((t / 3.6) * Math.PI * 2);
    bones.chest.scale.set(1 + 0.012 * breath, 1 + 0.02 * breath, 1 + 0.012 * breath);
    bones.head.position.y += 0.006 * p.H * (breath * 0.5 + 0.5);
    bones.head.rotation.z = 0.025 * Math.sin((t / 7.3) * Math.PI * 2);
    bones.head.rotation.x = 0.02 * Math.sin((t / 5.1) * Math.PI * 2);
    bones.arm_l.rotation.z = 0.04 + 0.02 * breath;
    bones.arm_r.rotation.z = -0.04 - 0.02 * breath;
    bones.eyes.scale.y = 1 - blink(t, this.seed) * 0.9;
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
export const AVATAR_SELF_LIGHT = { value: 0.22 };

function selfLight(mat: THREE.MeshStandardMaterial): void {
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (shader, renderer) => {
    prev.call(mat, shader, renderer);
    shader.uniforms.uSelfLight = AVATAR_SELF_LIGHT;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uSelfLight;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * uSelfLight;');
  };
  const key = mat.customProgramCacheKey();
  mat.customProgramCacheKey = () => `${key}|selfLight`;
}
