import * as THREE from 'three';
import { TABS, type Tab } from './bridge';
import { clock, easeInOut, Fade } from './clock';

/** Per-tab scene emphasis (docs/design.md 5.2). */
const TAB_LIGHT: Record<Tab, number> = { devices: 1, glow: 0.35, moods: 0.7, climate: 0.8 };
const TAB_S = 0.6; // motion 5
const TAB_S_REDUCED = 0.3; // 4.2
const SELECT_DIM = 0.85; // other objects darken 15% while a pin is selected
const OFFLINE_DESAT = 0.4;

export interface LookState {
  /** Tab weights, cross-fading; they sum to 1. */
  w: Record<Tab, number>;
  /** Ambient and key multiplier. */
  light: number;
  bloom: number;
  /** Glow tab light cones. */
  cones: number;
}

/**
 * Scene-wide look: tab emphasis, the selection dim, offline desaturation. Lit materials (standard and
 * physical) get a small shader patch that desaturates and darkens their non-emissive light, so light
 * fixtures, LED strips, screens and light pools keep their color in the Glow tab.
 */
export class Look {
  tab: Tab = 'devices';
  reduceMotion = false;
  private fades = Object.fromEntries(TABS.map((t) => [t, new Fade(t === 'devices' ? 1 : 0, easeInOut)])) as Record<Tab, Fade>;
  private sel = new Fade(1, easeInOut);
  private offline = new Fade(0, easeInOut);
  readonly uniforms = {
    uLookDesat: { value: 0 },
    uLookDim: { value: 1 },
    uLookSelDim: { value: 1 },
  };
  /** Shared by every light cone (Glow tab). */
  readonly coneAmount = { value: 0 };
  private patched = new WeakSet<THREE.Material>();
  private noSelf = { value: 0 };

  setTab(tab: Tab, instant = false): void {
    this.tab = tab;
    for (const t of TABS) {
      if (instant) this.fades[t].snap(t === tab ? 1 : 0);
      else this.fades[t].set(t === tab ? 1 : 0, this.reduceMotion ? TAB_S_REDUCED : TAB_S, clock.now, easeInOut);
    }
  }

  setSelected(any: boolean, instant = false): void {
    if (instant) this.sel.snap(any ? SELECT_DIM : 1);
    else this.sel.set(any ? SELECT_DIM : 1, 0.3, clock.now, easeInOut);
  }

  setOnline(online: boolean, instant = false): void {
    if (instant) this.offline.snap(online ? 0 : 1);
    else this.offline.set(online ? 0 : 1, 0.6, clock.now, easeInOut);
  }

  /** 0..1, how offline the look is (drives the post desaturation). */
  offlineDesat(now = clock.now): number {
    return this.offline.value(now) * OFFLINE_DESAT;
  }

  update(now = clock.now): LookState {
    const w = Object.fromEntries(TABS.map((t) => [t, this.fades[t].value(now)])) as Record<Tab, number>;
    const sum = TABS.reduce((a, t) => a + w[t], 0) || 1;
    for (const t of TABS) w[t] /= sum;
    const light = TABS.reduce((a, t) => a + w[t] * TAB_LIGHT[t], 0);
    this.uniforms.uLookDesat.value = 0.6 * w.glow;
    this.uniforms.uLookDim.value = 1 - 0.3 * w.glow;
    this.uniforms.uLookSelDim.value = this.sel.value(now);
    this.coneAmount.value = w.glow;
    return { w, light, bloom: 0.6 + 0.3 * w.glow, cones: w.glow };
  }

  /**
   * Patch a lit material once. `self` is 1 for the selected device's own materials, which skip the
   * selection dim.
   */
  patch(mat: THREE.Material, self: { value: number } = this.noSelf): void {
    const m = mat as THREE.MeshStandardMaterial;
    if (!m.isMeshStandardMaterial || this.patched.has(mat)) return;
    this.patched.add(mat);
    const prev = m.onBeforeCompile;
    const prevKey = m.customProgramCacheKey();
    const u = this.uniforms;
    m.onBeforeCompile = (shader, renderer) => {
      prev.call(m, shader, renderer);
      Object.assign(shader.uniforms, u, { uLookSelf: self });
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uLookDesat;\nuniform float uLookDim;\nuniform float uLookSelDim;\nuniform float uLookSelf;')
        .replace(
          '#include <opaque_fragment>',
          /* glsl */ `
          {
            vec3 lookBase = outgoingLight - totalEmissiveRadiance;
            float lookL = dot(lookBase, vec3(0.2126, 0.7152, 0.0722));
            lookBase = mix(lookBase, vec3(lookL), uLookDesat) * uLookDim * mix(uLookSelDim, 1.0, uLookSelf);
            outgoingLight = lookBase + totalEmissiveRadiance;
          }
          #include <opaque_fragment>`,
        );
    };
    m.customProgramCacheKey = () => `${prevKey}|look`;
    m.needsUpdate = true;
  }

  /** Patch every lit material under `root` that is not patched yet. */
  patchTree(root: THREE.Object3D): void {
    root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      for (const mat of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) this.patch(mat);
    });
  }
}
