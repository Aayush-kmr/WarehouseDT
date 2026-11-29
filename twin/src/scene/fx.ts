import * as THREE from 'three';

// Shared decals and shader materials for device effects. Everything here is driven by uniforms the
// device views set from the one animation clock.

const FLOOR_Y = 0.012;
let radial: THREE.Texture | undefined;

type RGBA = readonly [number, number, number, number];

/**
 * Texture computed in code: `texel(u, v)` returns straight RGBA in 0..1 at each texel center, v = 0 at
 * the bottom like UVs. No 2D canvas on purpose: WebKit dithers canvas gradients and blurs per channel,
 * and the un-premultiply on upload turns that dither in near-transparent texels into saturated dots.
 * A typed array uploads byte for byte. The alpha textures here keep one color for every texel, so
 * straight alpha filters and mips exactly like premultiplied, with no fringe.
 */
export function computedTexture(width: number, height: number, texel: (u: number, v: number) => RGBA, colorSpace: THREE.ColorSpace = THREE.NoColorSpace): THREE.DataTexture {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const c = texel((x + 0.5) / width, (y + 0.5) / height);
      for (let k = 0; k < 4; k++) data[(y * width + x) * 4 + k] = Math.round(Math.min(1, Math.max(0, c[k])) * 255);
    }
  }
  const t = new THREE.DataTexture(data, width, height, THREE.RGBAFormat);
  t.colorSpace = colorSpace;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

/** Soft radial falloff, white center to transparent edge. */
export function radialTexture(): THREE.Texture {
  radial ??= computedTexture(128, 128, (u, v) => {
    const t = Math.min(1, Math.hypot(u - 0.5, v - 0.5) * 2);
    return [1, 1, 1, Math.pow(1 - t, 2.2) * (1 - t * 0.2)];
  });
  return radial;
}

/**
 * Black rounded rectangle with a Gaussian blur, in texels of a size x size square (x from the left,
 * y from the top): the old canvas `roundRect` + `filter: blur(sigma px)`, computed in code.
 */
export function softRectTexture(size: number, rect: { x: number; y: number; w: number; h: number; r: number }, sigma: number, alpha: number): THREE.DataTexture {
  // Coverage of the rounded rect (1 texel of antialiasing), then a separable Gaussian blur.
  const cover = new Float32Array(size * size);
  const hx = rect.w / 2, hy = rect.h / 2, cx = rect.x + hx, cy = rect.y + hy;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const qx = Math.abs(x + 0.5 - cx) - hx + rect.r, qy = Math.abs(y + 0.5 - cy) - hy + rect.r;
      const d = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - rect.r;
      cover[y * size + x] = Math.min(1, Math.max(0, 0.5 - d));
    }
  }
  const radius = Math.ceil(sigma * 3);
  const kernel = Array.from({ length: radius * 2 + 1 }, (_, i) => Math.exp(-((i - radius) ** 2) / (2 * sigma * sigma)));
  const sum = kernel.reduce((a, b) => a + b, 0);
  const blur = (src: Float32Array, dx: number, dy: number) => {
    const dst = new Float32Array(size * size);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        let a = 0;
        for (let k = -radius; k <= radius; k++) {
          const sx = x + k * dx, sy = y + k * dy;
          if (sx >= 0 && sx < size && sy >= 0 && sy < size) a += src[sy * size + sx] * kernel[k + radius];
        }
        dst[y * size + x] = a / sum;
      }
    }
    return dst;
  };
  const field = blur(blur(cover, 1, 0), 0, 1);
  // Canvas rows run top down; texture rows bottom up (a canvas texture flips on upload).
  return computedTexture(size, size, (u, v) => [0, 0, 0, alpha * field[Math.floor((1 - v) * size) * size + Math.floor(u * size)]]);
}

/** Additive floor light pool. Color carries the strength (HDR values are fine). */
export function lightPool(width: number, depth: number): THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial> {
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(width, depth),
    new THREE.MeshBasicMaterial({
      map: radialTexture(),
      color: 0x000000,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    }),
  );
  m.rotation.x = -Math.PI / 2;
  m.position.y = FLOOR_Y;
  m.renderOrder = 2;
  m.name = 'pool';
  return m;
}

/** Soft dark contact shadow under cars and furniture. */
const blobTextures = new Map<number, THREE.Texture>();

export function blobShadow(width: number, depth: number, strength = 0.75): THREE.Mesh {
  let tex = blobTextures.get(strength);
  if (!tex) blobTextures.set(strength, (tex = softRectTexture(128, { x: 26, y: 20, w: 76, h: 88, r: 18 }, 14, strength)));
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(width * 1.35, depth * 1.2),
    new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, toneMapped: false }),
  );
  m.rotation.x = -Math.PI / 2;
  m.position.y = 0.006;
  m.renderOrder = 1;
  m.name = 'contact_shadow';
  return m;
}

const HSV = /* glsl */ `
vec3 hsv2rgb(vec3 c) {
  vec3 p = abs(fract(c.xxx + vec3(0.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0);
  return c.z * mix(vec3(1.0), clamp(p - 1.0, 0.0, 1.0), c.y);
}`;

/** LED strip pattern: 0 solid, 1 rainbow, 2 pulse, 3 chase. u runs 0..1 along the strip. A color
 * change sweeps from one end (uSweepDir 1 from u = 0, -1 from u = 1) or cross-fades (0). uPulse (0..1,
 * negative when idle) runs a bright band along the strip after a previewed color is confirmed (9.5).
 * uParty mixes in the party egg's rainbow chase (9.6) on top of whatever the strip shows. */
export const STRIP_PATTERN = /* glsl */ `
uniform float uTime;
uniform float uLevel;
uniform float uMode;
uniform vec3 uColor;
uniform vec3 uColorPrev;
uniform float uSweep;
uniform float uSweepDir;
uniform float uPulse;
uniform float uParty;
uniform float uPartyTime;
${HSV}
vec3 baseColor(float u) {
  float uu = uSweepDir > 0.5 ? u : 1.0 - u;
  float k = abs(uSweepDir) < 0.5 ? uSweep : clamp((uSweep * 1.2 - uu) / 0.2, 0.0, 1.0);
  return mix(uColorPrev, uColor, k);
}
vec3 stripColor(float u) {
  vec3 base = baseColor(u);
  vec3 c;
  if (uMode < 0.5) c = base;
  else if (uMode < 1.5) c = hsv2rgb(vec3(fract(u * 0.9 - uTime * 0.22), 0.85, 1.0));
  else if (uMode < 2.5) c = base * (0.25 + 0.75 * (0.5 + 0.5 * sin(uTime * 2.6 - u * 4.0)));
  else c = base * (0.08 + 1.4 * exp(-fract(u * 1.5 - uTime * 0.8) * 9.0));
  if (uPulse >= 0.0) {
    float uu = uSweepDir < -0.5 ? 1.0 - u : u;
    float x = (uu - (uPulse * 1.3 - 0.15)) / 0.09;
    c *= 1.0 + 1.6 * exp(-x * x);
  }
  c *= uLevel;
  if (uParty > 0.001) {
    vec3 p = hsv2rgb(vec3(fract(u * 1.4 - uPartyTime * 0.55), 0.9, 1.0)) * (0.3 + 1.1 * exp(-fract(u * 3.0 - uPartyTime * 1.3) * 4.0));
    c = mix(c, p, uParty);
  }
  return c;
}`;

export function stripUniforms() {
  return {
    uTime: { value: 0 },
    uLevel: { value: 0 },
    uMode: { value: 0 },
    uColor: { value: new THREE.Color(1, 1, 1) },
    uColorPrev: { value: new THREE.Color(1, 1, 1) },
    uSweep: { value: 1 },
    uSweepDir: { value: 0 },
    uPulse: { value: -1 },
    uParty: { value: 0 },
    uPartyTime: { value: 0 },
  };
}

export type StripUniforms = ReturnType<typeof stripUniforms>;

/** Emissive diffuser of an LED strip; UV.x runs along the strip. */
export function stripMaterial(u: StripUniforms): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: u,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      ${STRIP_PATTERN}
      void main() { gl_FragColor = vec4(vec3(0.02) + stripColor(vUv.x) * 4.0, 1.0); }`,
  });
}

/** Floor glow under a strip, following the same pattern. Plane UV.x along the strip. */
export function stripPoolMaterial(u: StripUniforms): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: u,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      ${STRIP_PATTERN}
      void main() {
        float across = 1.0 - abs(vUv.y * 2.0 - 1.0);
        float along = smoothstep(0.0, 0.18, vUv.x) * smoothstep(1.0, 0.82, vUv.x);
        float k = pow(max(across, 0.0), 2.2) * along;
        vec3 c = (stripColor(clamp((vUv.x - 0.1) / 0.8, 0.0, 1.0)) * 0.6
                + stripColor(clamp((vUv.x - 0.1) / 0.8 + 0.08, 0.0, 1.0)) * 0.4) * k * 1.4;
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
}

/** Slow moving gradient for the TV screen. */
export function tvScreenMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uOn: { value: 0 } },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      uniform float uTime;
      uniform float uOn;
      void main() {
        float t = uTime * 0.12;
        vec2 p = vUv;
        float n = sin(p.x * 3.0 + t * 2.0) + sin(p.y * 4.0 - t * 1.3) + sin((p.x + p.y) * 2.5 + t);
        vec3 a = vec3(0.04, 0.10, 0.55);
        vec3 b = vec3(0.10, 0.32, 0.90);
        vec3 c = vec3(0.05, 0.22, 0.48);
        vec3 col = mix(mix(a, b, 0.5 + 0.5 * sin(t + p.x * 2.0)), c, 0.5 + 0.5 * sin(n));
        vec3 off = vec3(0.004, 0.004, 0.005);
        gl_FragColor = vec4(mix(off, col * 0.8 * 2.2, uOn), 1.0);
      }`,
  });
}

/** Average TV gradient color at time t (matches the shader closely enough for light color). */
export function tvColorAt(t: number, out: THREE.Color): THREE.Color {
  const k = 0.5 + 0.5 * Math.sin(t * 0.12 + 1);
  const m = 0.5 + 0.5 * Math.sin(t * 0.25);
  const a = new THREE.Color(0.04, 0.1, 0.55).lerp(new THREE.Color(0.1, 0.32, 0.9), k);
  return out.copy(a).lerp(new THREE.Color(0.05, 0.22, 0.48), m * 0.6);
}

/** Floor ring for motion: grows from the center over its 1.2 s (uPhase 0..1), once. uStatic holds it
 * at mid radius and only fades (Reduce Motion). */
export function rippleMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uPhase: { value: 0 }, uColor: { value: new THREE.Color(1, 0.82, 0.4) }, uStatic: { value: 0 } },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      uniform float uPhase;
      uniform vec3 uColor;
      uniform float uStatic;
      void main() {
        float d = length(vUv - 0.5) * 2.0;
        float ph = clamp(uPhase, 0.0, 1.0);
        float r = uStatic > 0.5 ? 0.55 : 0.08 + 0.9 * (1.0 - (1.0 - ph) * (1.0 - ph));
        float fade = uStatic > 0.5 ? sin(ph * 3.14159) : pow(max(1.0 - ph, 0.0), 1.3) * smoothstep(0.0, 0.08, ph);
        float r1 = (d - r) / 0.03;
        float r2 = (d - r * 0.82) / 0.05;
        float ring = exp(-r1 * r1) + 0.25 * exp(-r2 * r2);
        float fill = smoothstep(r, 0.0, d) * 0.06;
        gl_FragColor = vec4(uColor * (ring * 1.4 + fill) * fade, 1.0);
      }`,
  });
}

/** Faint scanning cone for cameras. Geometry: open cone, apex at origin pointing down -y. */
export function coneMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uOn: { value: 1 }, uColor: { value: new THREE.Color(0.35, 0.6, 1.0) } },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying float vFres;
      void main() {
        vUv = uv;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vec3 n = normalize(normalMatrix * normal);
        vFres = pow(max(1.0 - abs(dot(n, normalize(-mv.xyz))), 0.0), 1.5);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      varying float vFres;
      uniform float uTime;
      uniform float uOn;
      uniform vec3 uColor;
      void main() {
        float along = 1.0 - vUv.y;           // 0 at the apex, 1 at the rim
        float fade = smoothstep(0.0, 0.15, along) * (1.0 - along * 0.85);
        float sx = (fract(along - uTime * 0.35) - 0.5) / 0.06;
        float scan = exp(-sx * sx) * 0.6;
        float a = (0.012 + 0.05 * vFres + scan * 0.035) * fade * uOn;
        gl_FragColor = vec4(uColor * a, 1.0);
      }`,
  });
}

/** Floor haze (CO, design 5.2): one layer of the 0.6 m volume; several stack at different heights.
 * The noise averages to 1, so uOpacity is the layer's mean opacity. */
export function hazeMaterial(seed: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: 0 },
      uColor: { value: new THREE.Color(1, 0.1, 0.05) },
      uSeed: { value: seed },
      uSize: { value: new THREE.Vector2(12, 18) },
    },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      uniform float uTime;
      uniform float uOpacity;
      uniform vec3 uColor;
      uniform float uSeed;
      uniform vec2 uSize;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float noise(vec2 p) {
        vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
      }
      float fbm(vec2 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 4; i++) { s += a * noise(p); p *= 2.03; a *= 0.5; } return s; }
      void main() {
        vec2 p = vUv * uSize * 0.32 + vec2(uSeed * 7.1, uSeed * 3.3);
        float n = fbm(p + vec2(uTime * 0.08, -uTime * 0.05) + fbm(p * 0.6 - uTime * 0.03));
        vec2 e = min(vUv, 1.0 - vUv);
        float edge = smoothstep(0.0, 0.04, min(e.x, e.y));
        float a = uOpacity * edge * clamp(0.35 + 1.4 * (n - 0.03), 0.0, 2.0);
        gl_FragColor = vec4(uColor, clamp(a, 0.0, 1.0));
      }`,
  });
}

/** Color wave rolling across the floor from the man cave (moods, motion 23). The band blends the
 * mood's two colors; uFlat > 0 is the Reduce Motion cross-fade (a uniform tint, no wave). */
export function moodWaveMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uOrigin: { value: new THREE.Vector2() },
      uRadius: { value: 0 },
      uFade: { value: 0 },
      uFlat: { value: 0 },
      uColor: { value: new THREE.Color() },
      uColor2: { value: new THREE.Color() },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vWorld = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vWorld;
      uniform vec2 uOrigin;
      uniform float uRadius;
      uniform float uFade;
      uniform float uFlat;
      uniform vec3 uColor;
      uniform vec3 uColor2;
      void main() {
        float d = distance(vWorld.xz, uOrigin);
        float bx = (d - uRadius) / 1.1;
        float band = exp(-bx * bx);
        float trail = smoothstep(uRadius + 0.3, uRadius - 6.0, d) * 0.25;
        vec3 col = mix(uColor, uColor2, clamp((uRadius - d) / 3.0, 0.0, 1.0));
        vec3 wave = col * (band * 1.5 + trail) * uFade;
        vec3 flatTint = mix(uColor, uColor2, 0.5) * 0.18 * uFlat;
        gl_FragColor = vec4(wave + flatTint, 1.0);
      }`,
  });
}

/** Additive fresnel rim used to highlight a selected device, in the device color. */
export function rimMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uAmount: { value: 0 }, uColor: { value: new THREE.Color(0.75, 0.85, 1.0) } },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    vertexShader: /* glsl */ `
      varying float vFres;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vec3 n = normalize(normalMatrix * normal);
        float fr = max(1.0 - abs(dot(n, normalize(-mv.xyz))), 0.0);
        vFres = fr * fr;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      varying float vFres;
      uniform float uAmount;
      uniform vec3 uColor;
      void main() { gl_FragColor = vec4(uColor * (0.06 + 1.2 * vFres * vFres) * uAmount, 1.0); }`,
  });
}

/** Web view size in CSS points, shared by every outline (updated on resize). */
export const VIEWPORT = { value: new THREE.Vector2(window.innerWidth, window.innerHeight) };

/** Screen-space 2 pt outline (inverted hull) in the device color: the selection rim light. */
export function outlineMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uAmount: { value: 0 }, uColor: { value: new THREE.Color(1, 1, 1) }, uWidth: { value: 2 }, uViewport: VIEWPORT },
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false,
    vertexShader: /* glsl */ `
      uniform float uWidth;
      uniform vec2 uViewport;
      void main() {
        vec4 clip = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        vec3 nv = normalize(normalMatrix * normal);
        vec2 dir = (projectionMatrix * vec4(nv, 0.0)).xy;
        float l = length(dir);
        if (l > 1e-5) dir /= l;
        // uWidth in CSS points: NDC per point is 2 / viewport size; gl viewport is in device pixels.
        vec2 px = 2.0 / uViewport;
        clip.xy += dir * uWidth * px * clip.w;
        gl_Position = clip;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uAmount;
      uniform vec3 uColor;
      void main() { gl_FragColor = vec4(uColor * 1.6, uAmount); }`,
  });
}

/** Glow tab light cone: soft additive volume from a fixture to the floor. */
export function lightConeMaterial(amount: { value: number }): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uAmount: amount, uColor: { value: new THREE.Color() } },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      varying float vFres;
      varying float vY;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vec3 n = normalize(normalMatrix * normal);
        vFres = abs(dot(n, normalize(-mv.xyz)));
        vY = uv.y;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      varying float vFres;
      varying float vY;
      uniform float uAmount;
      uniform vec3 uColor;
      void main() {
        float body = pow(max(vFres, 0.0), 1.6);
        float along = mix(0.35, 1.0, vY);
        gl_FragColor = vec4(uColor * body * along * 0.09 * uAmount, 1.0);
      }`,
  });
}

/** Selected camera's view frustum, 20% white, fading away from the lens. */
export function frustumMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uAmount: { value: 0 } },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      attribute float along;
      varying float vAlong;
      void main() { vAlong = along; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      varying float vAlong;
      uniform float uAmount;
      void main() { gl_FragColor = vec4(vec3(1.0), 0.2 * (1.0 - 0.55 * vAlong) * uAmount); }`,
  });
}
