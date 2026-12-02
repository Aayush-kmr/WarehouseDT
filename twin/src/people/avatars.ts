// Avatar rigs (design.md 11.1, 11.4): one skinned mesh per person (people/build_avatars.py) and the shared
// clips in moves.glb (people/build_moves.py), on the same Quaternius rig. Clips play through one
// AnimationMixer per avatar, cross-fading between them. Time comes from the twin clock, so shots and clips
// are deterministic.
import * as THREE from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { P } from '../scene/coords';

export const AVATAR_IDS = ['aayush', 'sid'] as const;

/** Yaw (about +y) that turns a glTF model (facing +z) toward a layout direction [fx, fz]. */
export const yawOf = (fx: number, fz: number): number => Math.atan2(fx, -fz);

export class Avatar {
  readonly root = new THREE.Group();
  readonly model: THREE.Object3D;
  readonly mixer: THREE.AnimationMixer;
  readonly meshes: THREE.SkinnedMesh[] = [];
  readonly materials: THREE.MeshStandardMaterial[] = [];
  private actions = new Map<string, THREE.AnimationAction>();
  private current?: THREE.AnimationAction;
  clipName = '';
  private lastNow = NaN;

  constructor(
    readonly id: string,
    gltf: GLTF,
    clips: THREE.AnimationClip[],
  ) {
    this.root.name = `person_${id}`;
    this.model = gltf.scene;
    this.root.add(this.model);
    this.model.traverse((o) => {
      const m = o as THREE.SkinnedMesh;
      if (!m.isSkinnedMesh) return;
      this.meshes.push(m);
      // The rest pose bounds miss sitting and lying poses: cull by a generous sphere around the rig instead.
      m.frustumCulled = false;
      for (const mat of Array.isArray(m.material) ? m.material : [m.material]) {
        const sm = mat as THREE.MeshStandardMaterial;
        sm.envMapIntensity = 0.6;
        selfLight(sm);
        this.materials.push(sm);
      }
    });
    this.mixer = new THREE.AnimationMixer(this.model);
    for (const clip of clips) {
      const action = this.mixer.clipAction(clip);
      action.enabled = true;
      this.actions.set(clip.name, action);
    }
  }

  get clips(): string[] {
    return [...this.actions.keys()];
  }

  /** Cross-fade to a clip (`fade` seconds). `once` plays it a single time and holds the last frame. */
  play(name: string, fade = 0.35, once = false): void {
    const next = this.actions.get(name);
    if (!next || next === this.current) return;
    next.reset();
    next.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, Infinity);
    next.clampWhenFinished = once;
    next.play();
    if (this.current && fade > 0) next.crossFadeFrom(this.current, fade, false);
    else if (this.current) this.current.stop();
    this.current = next;
    this.clipName = name;
  }

  /** Duration of a clip in seconds (0 if unknown). */
  duration(name: string): number {
    return this.actions.get(name)?.getClip().duration ?? 0;
  }

  /** Advance the animation to clock time `now` (handles pauses and jumps: shots set the time directly). */
  update(now: number): void {
    const dt = Number.isFinite(this.lastNow) ? now - this.lastNow : 0;
    this.lastNow = now;
    this.mixer.update(dt > 0 && dt < 1 ? dt : 0);
  }

  /** Stand at layout [x, z] facing layout direction [fx, fz]. */
  place(x: number, z: number, fx: number, fz: number, y = 0): void {
    this.root.position.copy(P(x, y, z));
    this.root.rotation.set(0, yawOf(fx, fz), 0);
  }
}

/** Neutral self-light on top of the scene light: a share of the surface color (texture times vertex color) is
 * added back as emission, so faces and clothes read true to color at phone scale in the warm, dim corners. */
export const AVATAR_SELF_LIGHT = { value: 0.2 };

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

/** The animation clips in moves.glb, by name. */
export function movesOf(gltf: GLTF): THREE.AnimationClip[] {
  return gltf.animations.map((clip) => {
    // Rotations only (plus the pelvis height): the avatars' skeletons have their own proportions (narrower
    // shoulders, a bigger head), and in-place clips leave where the avatar stands to the twin.
    clip.tracks = clip.tracks.filter((t) => t.name.endsWith('.quaternion') || t.name === 'pelvis.position');
    return clip;
  });
}
