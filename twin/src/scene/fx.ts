import * as THREE from 'three';

// Shared decals and shader materials for device effects. Everything here is driven by uniforms the
// device views set from the one animation clock.

const FLOOR_Y = 0.012;
let radial: THREE.Texture | undefined;

/** Soft radial falloff, white center to transparent edge. */
export function radialTexture(): THREE.Texture {
  if (radial) return radial;
  const size = 128;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  for (let i = 0; i <= 10; i++) {
    const t = i / 10;
    const a = Math.pow(1 - t, 2.2) * (1 - t * 0.2);
    grad.addColorStop(t, `rgba(255,255,255,${a.toFixed(3)})`);
  }
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  radial = new THREE.CanvasTexture(c);
  radial.colorSpace = THREE.NoColorSpace;
  return radial;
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
export function blobShadow(width: number, depth: number, strength = 0.75): THREE.Mesh {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  g.filter = 'blur(14px)';
  g.fillStyle = `rgba(0,0,0,${strength})`;
  g.beginPath();
  g.roundRect(26, 20, size - 52, size - 40, 18);
  g.fill();
  const tex = new THREE.CanvasTexture(c);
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

/** LED strip pattern: 0 solid, 1 rainbow, 2 pulse, 3 chase. u runs 0..1 along the strip. */
export const STRIP_PATTERN = /* glsl */ `
uniform float uTime;
uniform float uLevel;
uniform float uMode;
uniform vec3 uColor;
${HSV}
vec3 stripColor(float u) {
  vec3 c;
  if (uMode < 0.5) c = uColor;
  else if (uMode < 1.5) c = hsv2rgb(vec3(fract(u * 0.9 - uTime * 0.22), 0.85, 1.0));
  else if (uMode < 2.5) c = uColor * (0.25 + 0.75 * (0.5 + 0.5 * sin(uTime * 2.6 - u * 4.0)));
  else c = uColor * (0.08 + 1.4 * exp(-fract(u * 1.5 - uTime * 0.8) * 9.0));
  return c * uLevel;
}`;

export function stripUniforms() {
  return {
    uTime: { value: 0 },
    uLevel: { value: 0 },
    uMode: { value: 0 },
    uColor: { value: new THREE.Color(1, 1, 1) },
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
        float k = pow(across, 2.2) * along;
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
        vec3 a = vec3(0.08, 0.16, 0.65);
        vec3 b = vec3(0.70, 0.18, 0.50);
        vec3 c = vec3(0.05, 0.55, 0.62);
        vec3 col = mix(mix(a, b, 0.5 + 0.5 * sin(t + p.x * 2.0)), c, 0.5 + 0.5 * sin(n));
        vec3 off = vec3(0.012, 0.013, 0.016) * (0.6 + 0.4 * p.y);
        gl_FragColor = vec4(mix(off, col * 0.8, uOn), 1.0);
      }`,
  });
}

/** Average TV gradient color at time t (matches the shader closely enough for light color). */
export function tvColorAt(t: number, out: THREE.Color): THREE.Color {
  const k = 0.5 + 0.5 * Math.sin(t * 0.12 + 1);
  const m = 0.5 + 0.5 * Math.sin(t * 0.25);
  const a = new THREE.Color(0.08, 0.16, 0.65).lerp(new THREE.Color(0.7, 0.18, 0.5), k);
  return out.copy(a).lerp(new THREE.Color(0.05, 0.55, 0.62), m * 0.6);
}

/** Expanding floor ring (motion ripple). */
export function rippleMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uPhase: { value: 0 }, uColor: { value: new THREE.Color(0.55, 0.42, 1.0) }, uOn: { value: 0 } },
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
      uniform float uOn;
      void main() {
        float d = length(vUv - 0.5) * 2.0;
        float a = 0.0;
        for (int i = 0; i < 2; i++) {
          float ph = fract(uPhase + float(i) * 0.5);
          float r = ph;
          a += exp(-pow((d - r) / 0.035, 2.0)) * (1.0 - ph) * (1.0 - ph);
        }
        gl_FragColor = vec4(uColor * a * uOn * 1.6, 1.0);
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
        vFres = pow(1.0 - abs(dot(n, normalize(-mv.xyz))), 1.5);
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
        float scan = exp(-pow((fract(along - uTime * 0.35) - 0.5) / 0.06, 2.0)) * 0.6;
        float a = (0.012 + 0.05 * vFres + scan * 0.035) * fade * uOn;
        gl_FragColor = vec4(uColor * a, 1.0);
      }`,
  });
}

/** Rising haze over the floor (CO). One layer; several stack at different heights. */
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
        float edge = smoothstep(0.0, 0.06, min(e.x, e.y));
        float a = uOpacity * edge * smoothstep(0.25, 0.85, n);
        gl_FragColor = vec4(uColor * (0.6 + 0.6 * n), a);
      }`,
  });
}

/** Color wave rolling across the floor (moods). */
export function moodWaveMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uOrigin: { value: new THREE.Vector2() },
      uRadius: { value: 0 },
      uFade: { value: 0 },
      uColor: { value: new THREE.Color() },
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
      uniform vec3 uColor;
      void main() {
        float d = distance(vWorld.xz, uOrigin);
        float band = exp(-pow((d - uRadius) / 0.9, 2.0));
        float trail = smoothstep(uRadius + 0.2, uRadius - 5.0, d) * 0.22;
        gl_FragColor = vec4(uColor * (band * 1.6 + trail) * uFade, 1.0);
      }`,
  });
}

/** Rising heat shimmer: a vertical sheet of wavy warm streaks. */
export function shimmerMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uAmount: { value: 0 } },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      uniform float uTime;
      uniform float uAmount;
      void main() {
        float x = vUv.x + sin(vUv.y * 9.0 - uTime * 2.2 + vUv.x * 5.0) * 0.05;
        float s = pow(0.5 + 0.5 * sin(x * 30.0 + sin(vUv.y * 6.0 - uTime * 1.7) * 2.0), 10.0);
        float fade = smoothstep(0.0, 0.25, vUv.y) * smoothstep(1.0, 0.45, vUv.y)
                   * smoothstep(0.0, 0.2, vUv.x) * smoothstep(1.0, 0.8, vUv.x);
        gl_FragColor = vec4(vec3(1.0, 0.55, 0.3) * s * fade * uAmount * 0.12, 1.0);
      }`,
  });
}

/** Additive fresnel rim used to highlight a selected device. */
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
        vFres = pow(1.0 - abs(dot(n, normalize(-mv.xyz))), 2.0);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      varying float vFres;
      uniform float uAmount;
      uniform vec3 uColor;
      void main() { gl_FragColor = vec4(uColor * (0.02 + 0.55 * vFres * vFres) * uAmount, 1.0); }`,
  });
}
