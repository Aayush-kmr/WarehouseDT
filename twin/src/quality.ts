/**
 * Quality tiers. `full` is the desktop look (shadow maps, floor reflection, selective bloom, SMAA, every
 * light). `phone` is picked automatically on iOS and other WebKit browsers and on mobile GPUs: dynamic
 * resolution (never below 1.0x: it sheds bloom and the yard's detail first), MSAA in place of SMAA, a cheap threshold bloom in one merged post pass, no shadow maps
 * (cars keep their contact shadows, the couch its baked AO), no floor reflection, and only the hemisphere,
 * key and light-fixture spots as real lights (TV, strip, daylight and mood lights are emissive and floor
 * pools), with lighter car meshes.
 *
 * URL overrides for on-device experiments: `tier=full|phone`, then any of `shadows`, `reflection`,
 * `lod` (0/1), `bloom=selective|threshold|none`, `aa=smaa|msaa|none`, `lights=all|few`, `dpr=<fixed>`.
 */
export type Tier = 'full' | 'phone';

export interface Quality {
  tier: Tier;
  /** Real-time shadow maps (two spot lights). */
  shadows: boolean;
  /** Planar floor reflection pass. */
  reflection: boolean;
  /** `selective`: bloom only on emissive objects (an extra scene pass); `threshold`: bloom on what is brighter than
   * white, merged into the tone mapping pass. */
  bloom: 'selective' | 'threshold' | 'none';
  aa: 'smaa' | 'msaa' | 'none';
  /** `few`: no area lights and no point lights (their glow is faked by emissive and floor pools). */
  lights: 'all' | 'few';
  /** Lighter car meshes (about 60k triangles each). */
  carLod: boolean;
  /** Device pixel ratio: start, and the range dynamic resolution may use. */
  dpr: { start: number; min: number; max: number };
}

const FULL: Omit<Quality, 'tier'> = {
  shadows: true,
  reflection: true,
  bloom: 'selective',
  aa: 'smaa',
  lights: 'all',
  carLod: false,
  dpr: { start: 2, min: 1.5, max: 2 },
};

const PHONE: Omit<Quality, 'tier'> = {
  shadows: false,
  reflection: false,
  bloom: 'threshold',
  aa: 'msaa',
  lights: 'few',
  carLod: true,
  dpr: { start: 1.25, min: 1, max: 1.5 },
};

/** iOS (any browser there is WebKit), desktop Safari, Android and mobile GPUs get the phone tier. */
export function detectTier(ua = navigator.userAgent, gpu = probeGpu()): Tier {
  const iOS = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const webkitOnly = /AppleWebKit/.test(ua) && !/Chrome|Chromium|Edg|OPR|Firefox/.test(ua);
  const mobile = /Android|Mobile/.test(ua) || /Mali|Adreno|PowerVR|Apple GPU|Apple A\d|Immortalis|Xclipse/i.test(gpu);
  return iOS || webkitOnly || mobile ? 'phone' : 'full';
}

function probeGpu(): string {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return '';
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const name = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return name;
  } catch {
    return '';
  }
}

export function pickQuality(params: URLSearchParams): Quality {
  const forced = params.get('tier');
  const tier: Tier = forced === 'full' || forced === 'phone' ? forced : detectTier();
  const q: Quality = { tier, ...(tier === 'phone' ? PHONE : FULL), dpr: { ...(tier === 'phone' ? PHONE : FULL).dpr } };
  const flag = (k: string) => (params.has(k) ? params.get(k) !== '0' && params.get(k) !== 'false' : undefined);
  q.shadows = flag('shadows') ?? q.shadows;
  q.reflection = flag('reflection') ?? q.reflection;
  q.carLod = flag('lod') ?? q.carLod;
  const bloom = params.get('bloom');
  if (bloom === 'selective' || bloom === 'threshold' || bloom === 'none') q.bloom = bloom;
  else if (bloom === '0') q.bloom = 'none';
  const aa = params.get('aa');
  if (aa === 'smaa' || aa === 'msaa' || aa === 'none') q.aa = aa;
  const lights = params.get('lights');
  if (lights === 'all' || lights === 'few') q.lights = lights;
  return q;
}
