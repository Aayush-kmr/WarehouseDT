import * as THREE from 'three';
import {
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
      intensity: 0.9,
      luminanceThreshold: 0.35,
      luminanceSmoothing: 0.3,
      radius: 0.62,
    });
    this.bloom.ignoreBackground = true;
    const tone = new ToneMappingEffect({ mode: ToneMappingMode.AGX });
    const smaa = new SMAAEffect({ preset: SMAAPreset.MEDIUM });
    this.composer.addPass(new EffectPass(camera, this.bloom));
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
    this.gl.info.reset();
    this.reflection.render();
    this.totals.reflectionCalls = this.gl.info.render.calls;
    this.gl.shadowMap.needsUpdate = true;
    this.composer.render(dt);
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
