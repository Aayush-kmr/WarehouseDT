import * as THREE from 'three';
import {
  BlendFunction,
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
}

const MAX_DPR = 2;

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
const SLOW_FRAME_MS = 18;
const SLOW_FOR_S = 2;

/**
 * Renderer, post chain (selective bloom on emissive things, AgX tone mapping, SMAA), floor
 * reflection and adaptive quality.
 */
export class Renderer {
  readonly gl: THREE.WebGLRenderer;
  readonly bloom: SelectiveBloomEffect;
  readonly reflection: FloorReflection;
  readonly look = new LookEffect();
  readonly dissolve = new Dissolve();
  readonly tiltShift = new TiltShiftEffect();
  private tiltPass: EffectPass;
  private composer: EffectComposer;
  private dprCap: number;
  private slowFor = 0;
  private frameMs = 16;
  private last = performance.now();
  private adaptive: boolean;
  private totals = { calls: 0, triangles: 0, reflectionCalls: 0 };

  constructor(
    container: HTMLElement,
    scene: THREE.Scene,
    private camera: THREE.PerspectiveCamera,
    opts: { dpr?: number; adaptive: boolean },
  ) {
    this.adaptive = opts.adaptive;
    this.dprCap = opts.dpr ?? MAX_DPR;
    this.gl = new THREE.WebGLRenderer({
      antialias: false,
      powerPreference: 'high-performance',
      stencil: false,
      depth: true,
      preserveDrawingBuffer: false,
    });
    this.gl.outputColorSpace = THREE.SRGBColorSpace;
    this.gl.toneMapping = THREE.NoToneMapping; // done in the post chain (AgX)
    this.gl.shadowMap.enabled = true;
    this.gl.shadowMap.type = THREE.PCFShadowMap;
    // Shadow maps render once per frame in the main pass, not again for reflection and bloom.
    this.gl.shadowMap.autoUpdate = false;
    this.gl.info.autoReset = false;
    container.appendChild(this.gl.domElement);

    this.reflection = new FloorReflection(this.gl, scene, camera);
    this.composer = new EffectComposer(this.gl, { frameBufferType: THREE.HalfFloatType, multisampling: 0 });
    this.composer.addPass(new RenderPass(scene, camera));
    this.bloom = new SelectiveBloomEffect(scene, camera, {
      mipmapBlur: true,
      intensity: 0.6,
      luminanceThreshold: 0.8,
      luminanceSmoothing: 0.3,
      radius: 0.62,
    });
    this.bloom.ignoreBackground = true;
    const tone = new ToneMappingEffect({ mode: ToneMappingMode.AGX });
    const smaa = new SMAAEffect({ preset: SMAAPreset.MEDIUM });
    this.composer.addPass(new EffectPass(camera, this.bloom));
    this.composer.addPass(new EffectPass(camera, this.look));
    this.tiltPass = new EffectPass(camera, this.tiltShift);
    this.composer.addPass(this.tiltPass);
    this.composer.addPass(new EffectPass(camera, tone, smaa));
    this.resize();
  }

  get dpr(): number {
    return Math.min(window.devicePixelRatio || 1, this.dprCap);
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
    // The blur pass only runs while the diorama is up (one extra full-screen draw).
    this.tiltPass.enabled = (this.tiltShift.u('uAmount').value as number) > 0.002;
    this.gl.info.reset();
    this.reflection.render();
    this.totals.reflectionCalls = this.gl.info.render.calls;
    this.gl.shadowMap.needsUpdate = true;
    this.composer.render(dt);
    this.dissolve.draw(this.gl);
    this.totals.calls = this.gl.info.render.calls;
    this.totals.triangles = this.gl.info.render.triangles;
    const now = performance.now();
    const interval = now - this.last;
    this.last = now;
    // Frame time: CPU submit time, or the real frame interval when running continuously.
    const ms = interval < 250 ? interval : now - t0;
    this.frameMs = this.frameMs * 0.9 + ms * 0.1;
    if (this.adaptive && interval < 250) this.adapt(interval / 1000);
  }

  private adapt(dtReal: number): void {
    if (this.frameMs > SLOW_FRAME_MS) this.slowFor += dtReal;
    else this.slowFor = 0;
    if (this.slowFor > SLOW_FOR_S && (this.dprCap > 1.5 || this.reflection.enabled)) {
      this.dprCap = Math.min(this.dprCap, 1.5);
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
      dpr: this.dpr,
      reflections: this.reflection.enabled,
    };
  }
}
