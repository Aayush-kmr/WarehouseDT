import * as THREE from 'three';
import { TABS, type Tab } from './bridge';
import { clock, easeInOut, Fade } from './clock';

/**
 * Disco ball facets as a pattern of directions (ball space): mostly white with a rainbow tint, a spot wherever a
 * facet's ray points. Drawn once into a cube map at load (`Look.buildDisco`); lit materials look it up.
 */
const DISCO_PATTERN_GLSL = /* glsl */ `
float discoHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
vec3 discoPattern(vec3 d) {
  const float N = 26.0;
  const float M = 13.0;
  float lon = atan(d.z, d.x);
  float lat = asin(clamp(d.y, -1.0, 1.0));
  // Rings of facets: fewer per ring toward the poles, so spots keep their spacing (no fan under the ball).
  float row = floor((lat / 3.1415927 + 0.5) * M);
  float ring = max(3.0, floor(N * cos(((row + 0.5) / M - 0.5) * 3.1415927) + 0.5));
  vec2 cell = vec2(floor((lon / 6.2831853 + 0.5) * ring), row);
  float h = discoHash(cell);
  if (h < 0.3) return vec3(0.0);
  vec2 jit = vec2(discoHash(cell + 7.1), discoHash(cell + 3.7)) * 0.5 + 0.25;
  float clon = ((cell.x + jit.x) / ring - 0.5) * 6.2831853;
  float clat = ((cell.y + jit.y) / M - 0.5) * 3.1415927;
  vec3 cd = vec3(cos(clat) * cos(clon), sin(clat), cos(clat) * sin(clon));
  float ang = acos(clamp(dot(d, cd), -1.0, 1.0));
  float spot = smoothstep(0.05, 0.028, ang);
  vec3 hue = clamp(abs(fract(fract(h * 7.31) + vec3(0.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0) - 1.0, 0.0, 1.0);
  return mix(vec3(1.0), hue, 0.55) * spot;
}`;

/**
 * Disco ball spots on every lit surface: a spot lands wherever a facet's ray meets a surface facing the ball,
 * softer with distance. One cube map lookup per pixel (the pattern above, spun with the ball).
 */
const DISCO_GLSL = /* glsl */ `
uniform float uDisco;
uniform vec3 uDiscoPos;
uniform float uDiscoSpin;
uniform vec4 uDiscoBox;
uniform samplerCube uDiscoMap;
vec3 discoSpots(vec3 p, vec3 n) {
  // Walls stop the light: no spots outside the building (the yard, the street).
  if (p.x < uDiscoBox.x || p.x > uDiscoBox.z || p.z < uDiscoBox.y || p.z > uDiscoBox.w) return vec3(0.0);
  vec3 r = p - uDiscoPos;
  float dist = max(length(r), 1e-3);
  vec3 d = r / dist;
  float facing = clamp(dot(n, -d) * 1.6, 0.0, 1.0);
  if (facing <= 0.0) return vec3(0.0);
  float c = cos(uDiscoSpin);
  float s = sin(uDiscoSpin);
  d.xz = vec2(c * d.x - s * d.z, s * d.x + c * d.z);
  return textureLod(uDiscoMap, d, 0.0).rgb * facing * 2.4 / (1.0 + dist * dist / 60.0);
}`;

/** Cube map face size of the disco pattern: a spot's soft edge spans about 7 texels. */
const DISCO_MAP = 512;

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
    // Party egg (9.6): light spots thrown by the disco ball on every lit surface (walls, floor, car paint).
    uDisco: { value: 0 },
    uDiscoPos: { value: new THREE.Vector3() },
    uDiscoSpin: { value: 0 },
    /** Building footprint in world x/z (min x, min z, max x, max z). */
    uDiscoBox: { value: new THREE.Vector4(-1e3, -1e3, 1e3, 1e3) },
    uDiscoMap: { value: null as THREE.Texture | null },
  };
  /** Shared by every light cone (Glow tab). */
  readonly coneAmount = { value: 0 };
  private patched = new WeakSet<THREE.Material>();
  private noSelf = { value: 0 };

  /** Draw the disco pattern into its cube map (once, at load). */
  buildDisco(gl: THREE.WebGLRenderer): void {
    const target = new THREE.WebGLCubeRenderTarget(DISCO_MAP, { generateMipmaps: false, minFilter: THREE.LinearFilter, depthBuffer: false });
    const scene = new THREE.Scene();
    const sphere = new THREE.Mesh(
      new THREE.SphereGeometry(1, 16, 8),
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthTest: false,
        depthWrite: false,
        vertexShader: 'varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: `${DISCO_PATTERN_GLSL}\nvarying vec3 vDir; void main() { gl_FragColor = vec4(discoPattern(normalize(vDir)), 1.0); }`,
      }),
    );
    scene.add(sphere);
    const prev = gl.getRenderTarget();
    new THREE.CubeCamera(0.1, 10, target).update(gl, scene);
    gl.setRenderTarget(prev);
    sphere.geometry.dispose();
    sphere.material.dispose();
    this.uniforms.uDiscoMap.value = target.texture;
  }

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
      shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vLookWorld;').replace(
        '#include <project_vertex>',
        /* glsl */ `#include <project_vertex>
          {
            vec4 lookWorld = vec4(transformed, 1.0);
            #ifdef USE_INSTANCING
            lookWorld = instanceMatrix * lookWorld;
            #endif
            vLookWorld = (modelMatrix * lookWorld).xyz;
          }`,
      );
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\nuniform float uLookDesat;\nuniform float uLookDim;\nuniform float uLookSelDim;\nuniform float uLookSelf;\nvarying vec3 vLookWorld;\n${DISCO_GLSL}`)
        .replace(
          '#include <opaque_fragment>',
          /* glsl */ `
          {
            vec3 lookBase = outgoingLight - totalEmissiveRadiance;
            float lookL = dot(lookBase, vec3(0.2126, 0.7152, 0.0722));
            lookBase = mix(lookBase, vec3(lookL), uLookDesat) * uLookDim * mix(uLookSelDim, 1.0, uLookSelf);
            outgoingLight = lookBase + totalEmissiveRadiance;
            if (uDisco > 0.001) {
              vec3 discoN = inverseTransformDirection(normal, viewMatrix);
              outgoingLight += discoSpots(vLookWorld, discoN) * (diffuseColor.rgb * 0.7 + 0.3) * uDisco;
            }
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
