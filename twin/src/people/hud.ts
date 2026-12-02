// Marker, name tag and emote bubble (design.md 11.1). The floor disc is a soft pool in the person's marker
// color; the bubble is a sprite with one glyph drawn in code (laptop, controller, wrench, TV, music note, zzz,
// heart, a mug for chilling, "Away"), shown for 3 s on every activity change, then a small dot. The name tag is
// an HTML label (hidden in shots, like the zone labels).
import * as THREE from 'three';
import { CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import { computedTexture } from '../scene/fx';
import { clock, easeOut, Fade } from '../clock';

export type Glyph = 'laptop' | 'controller' | 'wrench' | 'tv' | 'note' | 'zzz' | 'heart' | 'away' | 'mug' | 'dot';
const CELLS: Glyph[] = ['laptop', 'controller', 'wrench', 'tv', 'note', 'zzz', 'heart', 'away', 'mug', 'dot'];
const COLS = 4;
const ROWS = 3;

/** The glyph for an activity (heart when the two are together on the couch). */
export function glyphFor(activity: string | undefined, together: boolean): Glyph {
  if (!activity) return 'away';
  if (together && (activity === 'chilling' || activity === 'watching_tv')) return 'heart';
  switch (activity) {
    case 'coding':
    case 'working':
      return 'laptop';
    case 'gaming':
      return 'controller';
    case 'fixing_car':
    case 'parts_bench':
    case 'being_handy':
      return 'wrench';
    case 'watching_tv':
      return 'tv';
    case 'dancing':
      return 'note';
    case 'sleeping':
      return 'zzz';
    default:
      return 'mug';
  }
}

// --- Glyph atlas (distance fields; no canvas) ----------------------------------------------------------------

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const seg = (x: number, y: number, ax: number, ay: number, bx: number, by: number, r: number) => {
  const px = x - ax;
  const py = y - ay;
  const dx = bx - ax;
  const dy = by - ay;
  const h = clamp01((px * dx + py * dy) / (dx * dx + dy * dy || 1));
  return Math.hypot(px - dx * h, py - dy * h) - r;
};
const box = (x: number, y: number, cx: number, cy: number, hw: number, hh: number, r: number) => {
  const qx = Math.abs(x - cx) - hw + r;
  const qy = Math.abs(y - cy) - hh + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
};
const circ = (x: number, y: number, cx: number, cy: number, r: number) => Math.hypot(x - cx, y - cy) - r;
const ellipse = (x: number, y: number, cx: number, cy: number, rx: number, ry: number) => (Math.hypot((x - cx) / rx, (y - cy) / ry) - 1) * Math.min(rx, ry);
const stroke = (d: number, w: number) => Math.abs(d) - w;
const poly = (x: number, y: number, pts: number[][], r: number) => Math.min(...pts.slice(1).map((p, i) => seg(x, y, pts[i][0], pts[i][1], p[0], p[1], r)));

/** Signed distance of the glyph in cell space (x, y in -1..1, y up). */
function glyph(g: Glyph, x: number, y: number): number {
  switch (g) {
    case 'laptop':
      return Math.min(stroke(box(x, y, 0, 0.2, 0.4, 0.27, 0.05), 0.065), box(x, y, 0, -0.17, 0.56, 0.06, 0.05));
    case 'controller': {
      const body = Math.min(ellipse(x, y, -0.27, 0, 0.27, 0.24), ellipse(x, y, 0.27, 0, 0.27, 0.24), box(x, y, 0, 0.06, 0.3, 0.16, 0.08));
      const holes = Math.min(circ(x, y, 0.3, 0.04, 0.065), seg(x, y, -0.39, 0.04, -0.21, 0.04, 0.03), seg(x, y, -0.3, -0.05, -0.3, 0.13, 0.03));
      return Math.max(body, -holes);
    }
    case 'wrench': {
      const shaft = seg(x, y, -0.38, -0.38, 0.16, 0.16, 0.085);
      const head = Math.max(circ(x, y, 0.3, 0.3, 0.2), -Math.min(circ(x, y, 0.3, 0.3, 0.09), box(x, y, 0.42, 0.42, 0.11, 0.11, 0.02)));
      return Math.min(shaft, head);
    }
    case 'tv':
      return Math.min(stroke(box(x, y, 0, 0.08, 0.5, 0.33, 0.06), 0.07), seg(x, y, -0.18, -0.38, 0.18, -0.38, 0.05), seg(x, y, 0, -0.26, 0, -0.38, 0.05));
    case 'note':
      return Math.min(ellipse(x, y, -0.18, -0.32, 0.17, 0.13), seg(x, y, -0.03, -0.3, -0.03, 0.42, 0.045), seg(x, y, -0.03, 0.42, 0.25, 0.25, 0.05));
    case 'zzz': {
      const z = (cx: number, cy: number, s: number) => poly(x, y, [[cx - s, cy + s], [cx + s, cy + s], [cx - s, cy - s], [cx + s, cy - s]], 0.045);
      return Math.min(z(-0.2, -0.15, 0.22), z(0.22, 0.25, 0.15));
    }
    case 'heart': {
      // Inigo Quilez's heart, tip down.
      const k = 0.72;
      const px = Math.abs(x) / k;
      const py = (y + 0.42) / k;
      if (py + px > 1) return (Math.hypot(px - 0.25, py - 0.75) - Math.SQRT2 / 4) * k;
      const m = 0.5 * Math.max(px + py, 0);
      return Math.sqrt(Math.min(px * px + (py - 1) ** 2, (px - m) ** 2 + (py - m) ** 2)) * Math.sign(px - py) * k;
    }
    case 'mug':
      return Math.min(box(x, y, -0.06, -0.12, 0.27, 0.27, 0.06), stroke(circ(x, y, 0.24, -0.1, 0.13), 0.045), seg(x, y, -0.15, 0.25, -0.1, 0.43, 0.035), seg(x, y, 0.02, 0.25, 0.07, 0.43, 0.035));
    case 'away': {
      // "Away" in strokes.
      const s = 0.05;
      const A = Math.min(poly(x, y, [[-0.78, -0.22], [-0.62, 0.22], [-0.46, -0.22]], s), seg(x, y, -0.71, -0.06, -0.53, -0.06, s));
      const w = poly(x, y, [[-0.36, 0.08], [-0.28, -0.22], [-0.2, 0.0], [-0.12, -0.22], [-0.04, 0.08]], s);
      const a = Math.min(stroke(circ(x, y, 0.13, -0.08, 0.12), s), seg(x, y, 0.25, 0.06, 0.25, -0.22, s));
      const yy = Math.min(seg(x, y, 0.36, 0.08, 0.46, -0.12, s), seg(x, y, 0.56, 0.08, 0.4, -0.34, s));
      return Math.min(A, w, a, yy);
    }
    case 'dot':
      return 1;
  }
}

let atlas: THREE.DataTexture | undefined;
function atlasTexture(): THREE.DataTexture {
  if (atlas) return atlas;
  const ink = [0.17, 0.17, 0.21];
  atlas = computedTexture(
    128 * COLS,
    128 * ROWS,
    (u, v) => {
      const col = Math.floor(u * COLS);
      const row = ROWS - 1 - Math.floor(v * ROWS);
      const g = CELLS[row * COLS + col];
      if (!g) return [0, 0, 0, 0];
      // Cell space: x, y in -1..1.
      const x = (u * COLS - col) * 2 - 1;
      const y = (v * ROWS - (ROWS - 1 - row)) * 2 - 1;
      const aa = 2 / 128;
      if (g === 'dot') {
        const d = circ(x, y, 0, 0, 0.5);
        return [0.98, 0.98, 1, clamp01(0.5 - d / aa)];
      }
      // Rounded bubble with a little tail.
      const bubble = Math.min(box(x, y, 0, 0.1, 0.84, 0.72, 0.42), poly(x, y, [[-0.12, -0.6], [0.0, -0.92], [0.12, -0.6]], 0.06));
      const a = clamp01(0.5 - bubble / aa);
      if (a <= 0) return [0, 0, 0, 0];
      const gd = glyph(g, x * 1.25, (y - 0.1) * 1.25);
      const k = clamp01(0.5 - gd / (aa * 1.25));
      const c = g === 'heart' ? [0.93, 0.33, 0.42] : ink;
      return [0.99 + (c[0] - 0.99) * k, 0.99 + (c[1] - 0.99) * k, 1 + (c[2] - 1) * k, a];
    },
    THREE.SRGBColorSpace,
  );
  return atlas;
}

const BUBBLE_S = 3;

/**
 * Every person's marker disc and emote bubble in one mesh (one draw call): instanced quads, each either a soft
 * disc on the floor in the person's color or a camera-facing bubble from the glyph atlas.
 */
export class HudLayer {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private pos: THREE.InstancedBufferAttribute;
  private data: THREE.InstancedBufferAttribute;
  private cell: THREE.InstancedBufferAttribute;
  private color: THREE.InstancedBufferAttribute;

  constructor(readonly slots: number) {
    const g = new THREE.InstancedBufferGeometry();
    const quad = new THREE.PlaneGeometry(1, 1);
    g.index = quad.index;
    g.setAttribute('position', quad.attributes.position);
    g.instanceCount = slots;
    this.pos = new THREE.InstancedBufferAttribute(new Float32Array(slots * 3), 3);
    this.data = new THREE.InstancedBufferAttribute(new Float32Array(slots * 4), 4);
    this.cell = new THREE.InstancedBufferAttribute(new Float32Array(slots * 2), 2);
    this.color = new THREE.InstancedBufferAttribute(new Float32Array(slots * 3), 3);
    for (const a of [this.pos, this.data, this.cell, this.color]) a.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('iPos', this.pos);
    g.setAttribute('iData', this.data);
    g.setAttribute('iCell', this.cell);
    g.setAttribute('iColor', this.color);
    const m = new THREE.ShaderMaterial({
      name: 'people_hud',
      transparent: true,
      depthWrite: false,
      toneMapped: false,
      uniforms: { uAtlas: { value: atlasTexture() }, uCell: { value: new THREE.Vector2(1 / COLS, 1 / ROWS) } },
      vertexShader: /* glsl */ `
        attribute vec3 iPos;
        attribute vec4 iData; // kind (0 disc, 1 bubble), size (m), alpha, unused
        attribute vec2 iCell;
        attribute vec3 iColor;
        varying vec2 vUv;
        varying vec4 vData;
        varying vec2 vCell;
        varying vec3 vColor;
        void main() {
          vUv = position.xy + 0.5;
          vData = iData;
          vCell = iCell;
          vColor = iColor;
          vec4 mv;
          if (iData.x < 0.5) {
            mv = modelViewMatrix * vec4(iPos + vec3(position.x, 0.0, -position.y) * iData.y, 1.0);
          } else {
            mv = modelViewMatrix * vec4(iPos, 1.0);
            mv.xy += vec2(position.x, position.y + 0.4) * iData.y;
          }
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uAtlas;
        uniform vec2 uCell;
        varying vec2 vUv;
        varying vec4 vData;
        varying vec2 vCell;
        varying vec3 vColor;
        void main() {
          vec3 c;
          float a;
          if (vData.x < 0.5) {
            float r = min(1.0, length(vUv - 0.5) * 2.0);
            a = pow(1.0 - r, 2.2) * (1.0 - r * 0.2);
            c = vColor;
          } else {
            vec4 t = texture2D(uAtlas, vCell + vUv * uCell);
            a = t.a;
            c = t.rgb;
          }
          a *= vData.z;
          if (a < 0.004) discard;
          gl_FragColor = vec4(c, a);
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.name = 'people_hud';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 12;
  }

  setDisc(i: number, at: THREE.Vector3, size: number, color: THREE.Color, alpha: number): void {
    this.pos.setXYZ(i, at.x, at.y, at.z);
    this.data.setXYZW(i, 0, size, alpha, 0);
    this.color.setXYZ(i, color.r, color.g, color.b);
    this.dirty();
  }

  setBubble(i: number, at: THREE.Vector3, size: number, g: Glyph, alpha: number): void {
    const k = CELLS.indexOf(g);
    this.pos.setXYZ(i, at.x, at.y, at.z);
    this.data.setXYZW(i, 1, size, alpha, 0);
    this.cell.setXY(i, (k % COLS) / COLS, (ROWS - 1 - Math.floor(k / COLS)) / ROWS);
    this.dirty();
  }

  private dirty(): void {
    for (const a of [this.pos, this.data, this.cell, this.color]) a.needsUpdate = true;
  }
}

/** One person's marker, bubble (slots in the shared HudLayer), name tag and game title (HTML labels). */
export class PersonHud {
  readonly tag: CSS2DObject;
  readonly title: CSS2DObject;
  private glyph: Glyph | undefined;
  private shownAt = -1e9;
  private grow = new Fade(0);
  private color: THREE.Color;
  private at = new THREE.Vector3();
  selected = false;

  constructor(
    private layer: HudLayer,
    private slot: number,
    private root: THREE.Object3D,
    name: string,
    color: string,
    private headTop: number,
  ) {
    this.color = new THREE.Color(color);
    const el = document.createElement('div');
    el.className = 'person-tag';
    el.textContent = name;
    el.style.setProperty('--marker', color);
    this.tag = new CSS2DObject(el);
    this.tag.position.y = headTop + 0.55;
    this.tag.visible = false;
    root.add(this.tag);
    const tl = document.createElement('div');
    tl.className = 'person-title';
    this.title = new CSS2DObject(tl);
    this.title.position.y = headTop + 0.02;
    this.title.visible = false;
    root.add(this.title);
  }

  /** Show a glyph: the full bubble for 3 s, then a small dot ("Away" stays). */
  set(g: Glyph, title?: string, now = clock.now, instant = false): void {
    if (g !== this.glyph) {
      this.glyph = g;
      this.shownAt = instant ? -1e9 : now;
      this.grow.snap(instant ? 1 : 0);
      if (!instant) {
        this.grow.set(1, 0.35, now, easeOut);
        clock.wake(now + BUBBLE_S + 0.4);
      }
    }
    (this.title.element as HTMLElement).textContent = title ?? '';
    this.title.visible = !!title;
  }

  /** True while the bubble pops in or shrinks to its dot. */
  busy(now: number): boolean {
    return now - this.shownAt < BUBBLE_S + 0.4;
  }

  update(now: number, opacity: number, visible: boolean): void {
    const g = this.glyph ?? 'dot';
    const age = now - this.shownAt;
    const full = g === 'away' || age < BUBBLE_S;
    const shrink = full ? 0 : Math.min(1, (age - BUBBLE_S) / 0.3);
    const cell: Glyph = shrink >= 0.5 ? 'dot' : g;
    const size = cell === 'dot' ? 0.11 : 0.42 * (0.35 + 0.65 * this.grow.value(now));
    const a = visible ? 1 : 0;
    this.root.updateMatrixWorld();
    this.at.setFromMatrixPosition(this.root.matrixWorld);
    this.layer.setDisc(this.slot * 2, this.at.clone().setY(this.at.y + 0.012), 0.85, this.color, 0.75 * opacity * a);
    this.at.y += this.headTop + (cell === 'dot' ? 0.12 : 0.1);
    this.layer.setBubble(this.slot * 2 + 1, this.at, size, cell, Math.min(1, opacity * 1.2) * a);
    this.tag.visible = visible && this.selected;
  }
}
