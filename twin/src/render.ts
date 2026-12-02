import * as THREE from 'three';
import {
  BloomEffect,
  BlendFunction,
  KernelSize,
  Effect,
  EffectAttribute,
  EffectComposer,
  EffectPass,
  RenderPass,
  SelectiveBloomEffect,
  SMAAEffect,
  SMAAPreset,
  ToneMappingEffect,
  ToneMappingMode,
} from 'postprocessing';
import { FloorReflection } from './scene/reflection';
import type { Quality } from './quality';

/**
 * Spot lights shade only the fragments inside their cone. A light with no color adds nothing, and most of the
 * frame (the yard, the walls, everything outside the fixture pools) is outside every cone, so skipping the BRDF
 * there gives the same picture for much less GPU work.
 */
const SPOT_LOOP = /(getSpotLightInfo\( spotLight, geometryPosition, directLight \);[\s\S]*?)RE_Direct\(/;
if (!SPOT_LOOP.test(THREE.ShaderChunk.lights_fragment_begin)) throw new Error('three spot light chunk changed');
THREE.ShaderChunk.lights_fragment_begin = THREE.ShaderChunk.lights_fragment_begin.replace(SPOT_LOOP, '$1if ( directLight.visible ) RE_Direct(');

export interface FrameStats {
  calls: number;
  reflectionCalls: number;
  triangles: number;
  textures: number;
  geometries: number;
  programs: number;
  frameMs: number;
  dpr: number;
  reflections: boolean;
  /** Frame cost (CPU submit to GPU done, from a fence), ms; 0 until measured. */
  gpuMs: number;
  tier: Quality['tier'];
  /** Frames drawn since load (render on demand: it stands still while nothing changes). */
  frames: number;
  /** Effects adaptive quality has turned off to hold the frame budget (phone tier), cheapest loss first. */
  shed: Shed[];
}

/** What adaptive quality may turn off before it lowers the resolution: bloom, then the yard's trees and props. */
export type Shed = 'bloom' | 'detail';

/** Threshold bloom (phone tier): HDR luminance where the glow starts, and a gain that matches the
 * selective look (the threshold pass also catches a little of the lit surroundings, so it runs a bit lower). */
const BLOOM_THRESHOLD = 2.6;
const THRESHOLD_GAIN = 0.9;

/**
 * Scene-wide look applied after bloom: offline desaturation (design 5.3) and the Climate tab heat
 * shimmer, a screen-space distortion inside the projected heater area (design 5.2).
 */
export class LookEffect extends Effect {
  constructor() {
    super(
      'LookEffect',
      /* glsl */ `
      uniform float uDesat;
      uniform vec4 uRect;
      uniform float uShimmer;
      uniform float uTime;
      void mainUv(inout vec2 uv) {
        if (uShimmer > 0.001) {
          vec2 r = (uv - uRect.xy) / max(uRect.zw - uRect.xy, vec2(1e-4));
          if (r.x > 0.0 && r.x < 1.0 && r.y > 0.0 && r.y < 1.0) {
            float m = smoothstep(0.0, 0.22, r.x) * smoothstep(1.0, 0.78, r.x) * smoothstep(0.0, 0.12, r.y) * smoothstep(1.0, 0.45, r.y);
            float n = sin(r.y * 34.0 - uTime * 4.6 + sin(r.x * 19.0 + uTime * 1.3) * 1.7) + 0.6 * sin(r.y * 67.0 - uTime * 7.3 + r.x * 11.0);
            uv.x += n * 0.0026 * m * uShimmer;
            uv.y -= (0.5 + 0.5 * sin(r.x * 23.0 + uTime * 2.7)) * 0.0016 * m * uShimmer;
          }
        }
      }
      void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
        float l = dot(inputColor.rgb, vec3(0.2126, 0.7152, 0.0722));
        outputColor = vec4(mix(inputColor.rgb, vec3(l), uDesat), inputColor.a);
      }`,
      {
        blendFunction: BlendFunction.NORMAL,
        uniforms: new Map<string, THREE.Uniform>([
          ['uDesat', new THREE.Uniform(0)],
          ['uRect', new THREE.Uniform(new THREE.Vector4())],
          ['uShimmer', new THREE.Uniform(0)],
          ['uTime', new THREE.Uniform(0)],
        ]),
      },
    );
  }
  u(name: 'uDesat' | 'uRect' | 'uShimmer' | 'uTime'): THREE.Uniform {
    return this.uniforms.get(name)!;
  }
}

/**
 * Toy diorama (design 9.6): a subtle tilt-shift blur. A sharp band around the model's middle, blur
 * growing toward the top and bottom of the web view.
 */
export class TiltShiftEffect extends Effect {
  constructor() {
    super(
      'TiltShiftEffect',
      /* glsl */ `
      uniform float uAmount;
      uniform float uFocus;
      uniform float uBand;
      void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
        float k = smoothstep(uBand, uBand + 0.28, abs(uv.y - uFocus)) * uAmount;
        if (k < 0.01) { outputColor = inputColor; return; }
        vec2 r = texelSize * 13.0 * k;
        vec4 acc = inputColor * 0.2;
        acc += texture2D(inputBuffer, uv + vec2( 1.0,  0.0) * r) * 0.1;
        acc += texture2D(inputBuffer, uv + vec2(-1.0,  0.0) * r) * 0.1;
        acc += texture2D(inputBuffer, uv + vec2( 0.0,  1.0) * r) * 0.1;
        acc += texture2D(inputBuffer, uv + vec2( 0.0, -1.0) * r) * 0.1;
        acc += texture2D(inputBuffer, uv + vec2( 0.7,  0.7) * r * 1.6) * 0.1;
        acc += texture2D(inputBuffer, uv + vec2(-0.7,  0.7) * r * 1.6) * 0.1;
        acc += texture2D(inputBuffer, uv + vec2( 0.7, -0.7) * r * 1.6) * 0.1;
        acc += texture2D(inputBuffer, uv + vec2(-0.7, -0.7) * r * 1.6) * 0.1;
        outputColor = acc;
      }`,
      {
        attributes: EffectAttribute.CONVOLUTION,
        uniforms: new Map<string, THREE.Uniform>([
          ['uAmount', new THREE.Uniform(0)],
          ['uFocus', new THREE.Uniform(0.5)],
          ['uBand', new THREE.Uniform(0.12)],
        ]),
      },
    );
  }
  u(name: 'uAmount' | 'uFocus' | 'uBand'): THREE.Uniform {
    return this.uniforms.get(name)!;
  }
}

/**
 * Reduce Motion camera cuts and garage jumps: the last frame is copied and faded out over the new one.
 */
class Dissolve {
  private tex?: THREE.FramebufferTexture;
  private scene = new THREE.Scene();
  private cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private mat = new THREE.ShaderMaterial({
    uniforms: { uTex: { value: null as THREE.Texture | null }, uAlpha: { value: 0 } },
    transparent: true,
    depthTest: false,
    depthWrite: false,
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: 'uniform sampler2D uTex; uniform float uAlpha; varying vec2 vUv; void main() { gl_FragColor = vec4(texture2D(uTex, vUv).rgb, uAlpha); }',
  });
  alpha = 0;
  constructor() {
    this.scene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mat));
  }
  /** Build the program at load (it draws to the screen, not into the post chain). */
  compile(gl: THREE.WebGLRenderer): void {
    gl.setRenderTarget(null);
    gl.compile(this.scene, this.cam);
  }
  snapshot(gl: THREE.WebGLRenderer): void {
    const size = gl.getDrawingBufferSize(new THREE.Vector2());
    if (!this.tex || this.tex.image.width !== size.x || this.tex.image.height !== size.y) {
      this.tex?.dispose();
      this.tex = new THREE.FramebufferTexture(size.x, size.y);
    }
    gl.setRenderTarget(null);
    gl.copyFramebufferToTexture(this.tex);
    this.mat.uniforms.uTex.value = this.tex;
  }
  draw(gl: THREE.WebGLRenderer): void {
    if (this.alpha <= 0.001 || !this.tex) return;
    this.mat.uniforms.uAlpha.value = this.alpha;
    const auto = gl.autoClear;
    gl.autoClear = false;
    gl.setRenderTarget(null);
    gl.render(this.scene, this.cam);
    gl.autoClear = auto;
  }
}
const effects = (...list: (Effect | undefined)[]): Effect[] => list.filter((e): e is Effect => !!e);

const SLOW_FRAME_MS = 18;
const SLOW_FOR_S = 2;
/** Dynamic resolution (phone tier) holds the frame cost (submit to GPU done) near this. */
const TARGET_MS = 14;
/** Frames further apart than this are not one continuous animation (render on demand slept between). */
const GAP_MS = 100;
/** Dynamic resolution ignores this long after the first continuous frames (load). */
const WARMUP_MS = 3000;

/**
 * Renderer, post chain, floor reflection and adaptive quality, per tier (src/quality.ts).
 * - full: RenderPass > selective bloom > look > tilt-shift (only while the diorama is up) > AgX + SMAA.
 * - phone: RenderPass (4x MSAA) > tilt-shift (only while up) > one merged pass: threshold bloom (half
 *   resolution), look, AgX. Dynamic resolution keeps the frame near TARGET_MS.
 */
export class Renderer {
  readonly gl: THREE.WebGLRenderer;
  readonly reflection: FloorReflection;
  readonly look = new LookEffect();
  readonly dissolve = new Dissolve();
  readonly tiltShift = new TiltShiftEffect();
  private bloom?: SelectiveBloomEffect | BloomEffect;
  private tiltPass: EffectPass;
  private composer: EffectComposer;
  private scale: number;
  private slowFor = 0;
  private frameMs = 16;
  private gpuMs = 0;
  private last = performance.now();
  private adaptive: boolean;
  private totals = { calls: 0, triangles: 0, reflectionCalls: 0 };
  private frames = 0;
  private dyn = { sum: 0, n: 0, gpuSum: 0, gpuN: 0, since: 0, upBlockedUntil: 0, firstFrame: 0 };
  private fence?: { sync: WebGLSync; t0: number };
  private fixed: boolean;
  private shedding: Shed[] = [];
  /** The yard's trees, hedge and props (shed after bloom). */
  detail: THREE.Object3D[] = [];

  constructor(
    container: HTMLElement,
    scene: THREE.Scene,
    private camera: THREE.PerspectiveCamera,
    readonly quality: Quality,
    opts: { dpr?: number; adaptive: boolean },
  ) {
    this.adaptive = opts.adaptive;
    this.fixed = opts.dpr !== undefined;
    this.scale = opts.dpr ?? quality.dpr.start;
    this.gl = new THREE.WebGLRenderer({
      antialias: false,
      powerPreference: 'high-performance',
      stencil: false,
      // Only full-screen passes draw to the canvas (the scene has its own depth in the post chain's buffer).
      depth: false,
      preserveDrawingBuffer: false,
    });
    this.gl.outputColorSpace = THREE.SRGBColorSpace;
    this.gl.toneMapping = THREE.NoToneMapping; // done in the post chain (AgX)
    this.gl.shadowMap.enabled = quality.shadows;
    this.gl.shadowMap.type = THREE.PCFShadowMap;
    // Shadow maps render once per frame in the main pass, not again for reflection and bloom.
    this.gl.shadowMap.autoUpdate = false;
    this.gl.info.autoReset = false;
    container.appendChild(this.gl.domElement);

    this.reflection = new FloorReflection(this.gl, scene, camera);
    this.reflection.enabled = quality.reflection;
    this.composer = new EffectComposer(this.gl, { frameBufferType: THREE.HalfFloatType, multisampling: quality.aa === 'msaa' ? 4 : 0 });
    // Nothing reads the scene's depth after the scene pass: with MSAA, don't resolve it or keep it (bandwidth).
    for (const b of [this.composer.inputBuffer, this.composer.outputBuffer]) {
      b.resolveDepthBuffer = false;
      b.storeMultisampledDepthBuffer = false;
    }
    this.composer.addPass(new RenderPass(scene, camera));
    const bloomOpts = { mipmapBlur: true, intensity: 0.6, luminanceSmoothing: 0.3, radius: 0.62 };
    if (quality.bloom === 'selective') {
      const b = new SelectiveBloomEffect(scene, camera, { ...bloomOpts, luminanceThreshold: 0.8 });
      b.ignoreBackground = true;
      this.bloom = b;
    } else if (quality.bloom === 'threshold') {
      // Only emissive things (lenses, LEDs, screens, lamps) get brighter than this before tone mapping.
      // Kawase blur: the mipmap blur renders black when the composer uses MSAA (postprocessing 6.39).
      this.bloom = new BloomEffect({
        ...bloomOpts,
        mipmapBlur: false,
        kernelSize: KernelSize.LARGE,
        luminanceThreshold: BLOOM_THRESHOLD,
        luminanceSmoothing: 0.5,
        resolutionScale: 0.5,
      });
    }
    const tone = new ToneMappingEffect({ mode: ToneMappingMode.AGX });
    const smaa = quality.aa === 'smaa' ? new SMAAEffect({ preset: SMAAPreset.MEDIUM }) : undefined;
    this.tiltPass = new EffectPass(camera, this.tiltShift);
    if (quality.tier === 'full') {
      if (this.bloom) this.composer.addPass(new EffectPass(camera, this.bloom));
      this.composer.addPass(new EffectPass(camera, this.look));
      this.composer.addPass(this.tiltPass);
      this.composer.addPass(new EffectPass(camera, ...effects(tone, smaa)));
    } else {
      // One full-screen pass after the scene (the blur pass only exists while the diorama is up).
      this.composer.addPass(this.tiltPass);
      this.composer.addPass(new EffectPass(camera, ...effects(this.bloom, this.look, tone)));
      if (smaa) this.composer.addPass(new EffectPass(camera, smaa));
    }
    this.resize();
  }

  /**
   * Compile every program before the first frame, for the buffer the scene really renders into (the post
   * chain's linear input). Compiling for the screen would build each one twice (sRGB and linear output).
   * Then draw everything once: a compiled program still builds its GPU pipeline (blend state, target format,
   * sample count) and uploads its textures on its first draw, which on a phone is a frame of 100 to 600 ms.
   * The caller draws a real frame right after, in the same task, so this one is never presented.
   */
  async compile(scene: THREE.Scene): Promise<void> {
    const prev = this.gl.getRenderTarget();
    // Hidden things (the disco ball, haze, rims, cones, rings, daylight) compile too, and materials that fade
    // (walls, roof, fixtures, door slats) in both variants: otherwise each compiles on first show, a hitch of a
    // few hundred milliseconds on a phone.
    const hidden: THREE.Object3D[] = [];
    scene.traverse((o) => {
      if (!o.visible) {
        hidden.push(o);
        o.visible = true;
      }
    });
    const fading = new Set<THREE.Material>();
    scene.traverse((o) => {
      const m = (o as THREE.Mesh).material;
      for (const mat of Array.isArray(m) ? m : m ? [m] : []) if (mat.userData.fades) fading.add(mat);
    });
    const was = new Map([...fading].map((m) => [m, m.transparent]));
    const fade = (on: boolean | Map<THREE.Material, boolean>) => {
      for (const mat of fading) {
        mat.transparent = typeof on === 'boolean' ? on : on.get(mat)!;
        mat.depthWrite = !mat.transparent;
        mat.needsUpdate = true;
      }
    };
    // compileAsync picks the output color space from the current render target, synchronously: set it right
    // before each call (a frame may run while the first one waits).
    const compile = () => {
      this.gl.setRenderTarget(this.composer.inputBuffer);
      return this.gl.compileAsync(scene, this.camera);
    };
    try {
      fade(false);
      await compile();
      fade(true);
      await compile();
      this.gl.setRenderTarget(prev);
      this.dissolve.compile(this.gl);
      // Warm draws: everything shown, fading materials in both variants, with the blur pass and the dissolve.
      this.tiltPass.enabled = true;
      this.composer.render(0);
      fade(false);
      this.composer.render(0);
      this.dissolve.snapshot(this.gl);
      this.dissolve.alpha = 0.5;
      this.dissolve.draw(this.gl);
      this.dissolve.alpha = 0;
    } finally {
      fade(was);
      for (const o of hidden) o.visible = false;
      this.tiltPass.enabled = false;
      this.gl.setRenderTarget(prev);
    }
  }

  /** Mark an object as glowing (selective bloom; threshold bloom finds emissive things by brightness). */
  addBloom(obj: THREE.Object3D): void {
    if (this.bloom instanceof SelectiveBloomEffect) this.bloom.selection.add(obj);
  }

  set bloomIntensity(v: number) {
    if (this.bloom) this.bloom.intensity = this.shedding.includes('bloom') ? 0 : v * (this.quality.bloom === 'threshold' ? THRESHOLD_GAIN : 1);
  }

  get dpr(): number {
    return Math.min(window.devicePixelRatio || 1, this.scale);
  }

  resize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.gl.setPixelRatio(this.dpr);
    this.gl.setSize(w, h);
    this.composer.setSize(w, h);
    this.reflection.setSize(w * this.dpr, h * this.dpr);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  set exposure(v: number) {
    this.gl.toneMappingExposure = v;
  }

  render(dt: number): void {
    const t0 = performance.now();
    this.frames++;
    // The blur pass only runs while the diorama is up (one extra full-screen draw).
    this.tiltPass.enabled = (this.tiltShift.u('uAmount').value as number) > 0.002;
    this.gl.info.reset();
    this.reflection.render();
    this.totals.reflectionCalls = this.gl.info.render.calls;
    if (this.quality.shadows) this.gl.shadowMap.needsUpdate = true;
    this.composer.render(dt);
    this.dissolve.draw(this.gl);
    this.totals.calls = this.gl.info.render.calls;
    this.totals.triangles = this.gl.info.render.triangles;
    const now = performance.now();
    const interval = now - this.last;
    this.last = now;
    // Frame time: the real frame interval while animating continuously, else the CPU submit time.
    const continuous = interval < GAP_MS;
    const ms = continuous ? interval : now - t0;
    this.frameMs = continuous ? this.frameMs * 0.9 + ms * 0.1 : ms;
    this.probeGpu(t0);
    if (!this.adaptive || this.fixed) return;
    if (this.quality.tier === 'phone') {
      if (continuous) this.dynamicResolution(interval, now);
    } else if (continuous) this.adapt(interval / 1000);
  }

  /**
   * Frame cost estimate without timer queries (WebKit has none): a fence after the frame, polled until
   * the GPU is done. Accurate while under budget (nothing queued ahead), an upper bound when over it.
   */
  private probeGpu(t0: number): void {
    const gl = this.gl.getContext() as WebGL2RenderingContext;
    if (this.fence || !gl.fenceSync || this.frames % 3 !== 0) return;
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    if (!sync) return;
    gl.flush();
    this.fence = { sync, t0 };
    const poll = () => {
      const f = this.fence;
      if (!f) return;
      const elapsed = performance.now() - f.t0;
      if (gl.getSyncParameter(f.sync, gl.SYNC_STATUS) === gl.SIGNALED || elapsed > 200) {
        gl.deleteSync(f.sync);
        this.fence = undefined;
        if (elapsed <= 200) {
          this.gpuMs = this.gpuMs ? this.gpuMs * 0.8 + elapsed * 0.2 : elapsed;
          this.dyn.gpuSum += elapsed;
          this.dyn.gpuN++;
        }
        return;
      }
      setTimeout(poll, 1);
    };
    setTimeout(poll, 1);
  }

  /**
   * Phone tier: every half second of continuous frames, check the budget (60 Hz kept, frame cost under
   * TARGET_MS). Over it: come back down from any resolution above the start, then shed bloom, then the yard's
   * detail, and only then lower the resolution, never below `dpr.min` (1.0). With two calm seconds of headroom,
   * the same steps run back up in reverse, then the resolution climbs to `dpr.max`.
   */
  private dynamicResolution(interval: number, now: number): void {
    const d = this.dyn;
    // The first seconds after load are texture uploads and first draws, not the steady cost.
    if (!d.firstFrame) d.firstFrame = now;
    if (now - d.firstFrame < WARMUP_MS) {
      d.since = now;
      d.sum = d.n = d.gpuSum = d.gpuN = 0;
      return;
    }
    if (!d.since) d.since = now;
    d.sum += interval;
    d.n++;
    if (now - d.since < 500 || d.n < 12) return;
    const avg = d.sum / d.n;
    const gpu = d.gpuN ? d.gpuSum / d.gpuN : 0;
    d.sum = d.n = d.gpuSum = d.gpuN = 0;
    d.since = now;
    const { start, min, max } = this.quality.dpr;
    const sheddable: Shed[] = ['bloom', 'detail'];
    let next = this.scale;
    if (avg > 19 || gpu > TARGET_MS + 2) {
      d.upBlockedUntil = now + 6000;
      const over = Math.max(avg / 16.7, gpu / TARGET_MS);
      // Pixels scale with the square of the ratio: aim straight for the budget, at most 25% at once.
      const step = (floor: number) => Math.max(floor, this.scale * Math.max(0.75, Math.min(0.95, 1 / Math.sqrt(over))));
      const toShed = sheddable.find((e) => !this.shedding.includes(e));
      if (this.scale > start + 0.01) next = step(start);
      else if (toShed) return this.shed(toShed, true);
      else next = step(min);
    } else if (gpu > 0 && gpu < TARGET_MS * 0.7 && now > d.upBlockedUntil) {
      d.upBlockedUntil = now + 2000;
      if (this.scale < start - 0.01) next = Math.min(start, this.scale + 0.1);
      else if (this.shedding.length) return this.shed(this.shedding[this.shedding.length - 1], false);
      else next = Math.min(max, this.scale + 0.1);
    }
    next = Math.round(next * 20) / 20;
    if (Math.abs(next - this.scale) >= 0.05 && Math.min(window.devicePixelRatio || 1, next) !== this.dpr) {
      this.scale = next;
      this.resize();
    } else this.scale = next;
  }

  /** Turn an effect off (or back on) without a shader change: no compile, no long frame. */
  shed(effect: Shed, on: boolean): void {
    if (on === this.shedding.includes(effect)) return;
    this.shedding = on ? [...this.shedding, effect] : this.shedding.filter((e) => e !== effect);
    if (effect === 'bloom' && this.bloom) {
      // The composite stays in the pass at intensity 0; its blur passes stop.
      const b = this.bloom as unknown as Record<string, unknown>;
      if (on) b.update = () => undefined;
      else delete b.update; // back to BloomEffect.prototype.update
      if (on) this.bloom.intensity = 0;
    }
    if (effect === 'detail') for (const o of this.detail) o.visible = !on;
  }

  /** Full tier: after two slow seconds, drop to 1.5x and turn the floor reflection off. */
  private adapt(dtReal: number): void {
    if (this.frameMs > SLOW_FRAME_MS) this.slowFor += dtReal;
    else this.slowFor = 0;
    if (this.slowFor > SLOW_FOR_S && (this.scale > 1.5 || this.reflection.enabled)) {
      this.scale = Math.min(this.scale, 1.5);
      this.reflection.enabled = false;
      this.slowFor = 0;
      this.resize();
    }
  }

  stats(): FrameStats {
    const info = this.gl.info;
    return {
      calls: this.totals.calls,
      reflectionCalls: this.totals.reflectionCalls,
      triangles: this.totals.triangles,
      textures: info.memory.textures,
      geometries: info.memory.geometries,
      programs: info.programs?.length ?? 0,
      frameMs: Math.round(this.frameMs * 100) / 100,
      gpuMs: Math.round(this.gpuMs * 100) / 100,
      dpr: this.dpr,
      reflections: this.reflection.enabled,
      frames: this.frames,
      tier: this.quality.tier,
      shed: [...this.shedding],
    };
  }
}
