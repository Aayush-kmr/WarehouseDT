// Tiny storybook people (design.md 11.1): about 3 heads tall, built from rounded shapes (eggs, spheres, capsules,
// rings) in code. Every shape is rigidly bound to one bone of a small rig, so a figure is one skinned mesh, one
// material (vertex colors) and one draw call. The figure faces +z; y is up; the feet stand on y = 0.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export interface FigureLook {
  height: number;
  skin: string;
  cheeks: string;
  hair: { kind: 'swept' | 'curly'; color: string };
  beard?: string;
  glasses?: string;
  top: {
    kind: 'quarter_zip' | 'overshirt';
    color: string;
    trim: string;
    inner: string;
    zip?: string;
  };
  pants: string;
  shoes: [upper: string, sole: string];
  watch?: 'l' | 'r';
  chain?: string;
}

/** Bones, in order (index = skin index). */
export const BONES = [
  'root',
  'hips',
  'chest',
  'head',
  'eyes',
  'arm_l',
  'hand_l',
  'arm_r',
  'hand_r',
  'leg_l',
  'foot_l',
  'leg_r',
  'foot_r',
] as const;
export type BoneName = (typeof BONES)[number];
const B = Object.fromEntries(BONES.map((n, i) => [n, i])) as Record<BoneName, number>;
const PARENT: Record<BoneName, BoneName | null> = {
  root: null,
  hips: 'root',
  chest: 'hips',
  head: 'chest',
  eyes: 'head',
  arm_l: 'chest',
  hand_l: 'arm_l',
  arm_r: 'chest',
  hand_r: 'arm_r',
  leg_l: 'hips',
  foot_l: 'leg_l',
  leg_r: 'hips',
  foot_r: 'leg_r',
};

/** Rest positions (model space) and the measures the shapes and animations share. */
export function proportions(H: number) {
  const headR = H / 6;
  const headC = new THREE.Vector3(0, H - headR * 0.98, 0.0);
  return {
    H,
    headR,
    headC,
    hipY: 0.33 * H,
    chestY: 0.47 * H,
    neckY: 0.645 * H,
    shoulder: new THREE.Vector3(0.125 * H, 0.585 * H, 0),
    armLen: 0.22 * H,
    armR: 0.042 * H,
    leg: new THREE.Vector3(0.058 * H, 0.31 * H, 0),
    legLen: 0.25 * H,
    legR: 0.05 * H,
    torso: { rx: 0.135 * H, ry: 0.175 * H, rz: 0.105 * H },
  };
}
export type Proportions = ReturnType<typeof proportions>;

function restPositions(p: Proportions): Record<BoneName, THREE.Vector3> {
  const { H } = p;
  return {
    root: new THREE.Vector3(0, 0, 0),
    hips: new THREE.Vector3(0, p.hipY, 0),
    chest: new THREE.Vector3(0, p.chestY, 0),
    head: new THREE.Vector3(0, p.neckY, 0),
    eyes: new THREE.Vector3(0, p.headC.y + p.headR * 0.02, p.headR * 0.8),
    arm_l: new THREE.Vector3(p.shoulder.x, p.shoulder.y, 0),
    hand_l: new THREE.Vector3(p.shoulder.x + 0.03 * H, p.shoulder.y - p.armLen, 0),
    arm_r: new THREE.Vector3(-p.shoulder.x, p.shoulder.y, 0),
    hand_r: new THREE.Vector3(-p.shoulder.x - 0.03 * H, p.shoulder.y - p.armLen, 0),
    leg_l: new THREE.Vector3(p.leg.x, p.leg.y, 0),
    foot_l: new THREE.Vector3(p.leg.x, 0.06 * H, 0),
    leg_r: new THREE.Vector3(-p.leg.x, p.leg.y, 0),
    foot_r: new THREE.Vector3(-p.leg.x, 0.06 * H, 0),
  };
}

interface Part {
  geo: THREE.BufferGeometry;
  bone: number;
}

class Builder {
  parts: Part[] = [];
  add(geo: THREE.BufferGeometry, m: THREE.Matrix4, bone: BoneName, color: string, shade = 0.12): void {
    const g = geo.clone();
    g.deleteAttribute('uv');
    g.applyMatrix4(m);
    g.computeBoundingBox();
    const box = g.boundingBox!;
    const pos = g.attributes.position as THREE.BufferAttribute;
    const c = new THREE.Color(color);
    const col = new Float32Array(pos.count * 3);
    const h = Math.max(1e-6, box.max.y - box.min.y);
    for (let i = 0; i < pos.count; i++) {
      // Soft shading: a touch darker toward the bottom of each shape.
      const k = 1 - shade + shade * ((pos.getY(i) - box.min.y) / h);
      col[i * 3] = c.r * k;
      col[i * 3 + 1] = c.g * k;
      col[i * 3 + 2] = c.b * k;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const si = new Uint16Array(pos.count * 4);
    const sw = new Float32Array(pos.count * 4);
    for (let i = 0; i < pos.count; i++) {
      si[i * 4] = B[bone];
      sw[i * 4] = 1;
    }
    g.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4));
    g.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
    this.parts.push({ geo: g, bone: B[bone] });
  }

  /** Ellipsoid at `c` with radii, optionally turned (Euler), `seg` around. */
  blob(c: THREE.Vector3, r: [number, number, number], bone: BoneName, color: string, seg = 16, rot?: THREE.Euler, shade?: number): void {
    const geo = new THREE.SphereGeometry(1, seg, Math.max(5, Math.round(seg * 0.62)));
    const m = new THREE.Matrix4().compose(c, new THREE.Quaternion().setFromEuler(rot ?? new THREE.Euler()), new THREE.Vector3(...r));
    this.add(geo, m, bone, color, shade);
  }

  /** Capsule from a to b. */
  capsule(a: THREE.Vector3, b: THREE.Vector3, radius: number, bone: BoneName, color: string, radial = 12, shade?: number): void {
    const len = a.distanceTo(b);
    const geo = new THREE.CapsuleGeometry(radius, Math.max(1e-4, len), 3, radial);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
    const m = new THREE.Matrix4().compose(a.clone().add(b).multiplyScalar(0.5), q, new THREE.Vector3(1, 1, 1));
    this.add(geo, m, bone, color, shade);
  }

  /** Ring (torus) at c, its axis along `axis`, optionally only an arc. */
  ring(
    c: THREE.Vector3,
    axis: THREE.Vector3,
    R: number,
    tube: number,
    bone: BoneName,
    color: string,
    seg = 20,
    arc = Math.PI * 2,
    spin = 0,
    scale?: THREE.Vector3,
  ): void {
    const geo = new THREE.TorusGeometry(R, tube, 5, seg, arc);
    geo.rotateZ(spin);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), axis.clone().normalize());
    const m = new THREE.Matrix4().compose(c, q, scale ?? new THREE.Vector3(1, 1, 1));
    this.add(geo, m, bone, color, 0.05);
  }

  /**
   * Cap on an ellipsoid (hair, beard): around `axis`, out to an edge angle that varies with the direction around
   * the axis (`edge(phi)`, phi 0 toward +z), with a rounded rim that rolls in under itself. Smooth edges.
   */
  cap(
    c: THREE.Vector3,
    radii: [number, number, number],
    axis: THREE.Vector3,
    edge: (phi: number) => number,
    bone: BoneName,
    color: string,
    segU = 36,
    segV = 9,
    shade = 0.1,
  ): THREE.Vector3[] {
    const a = axis.clone().normalize();
    const f = new THREE.Vector3(0, 0, 1).addScaledVector(a, -a.z).normalize();
    const sd = new THREE.Vector3().crossVectors(a, f);
    const dirAt = (phi: number, th: number) =>
      a
        .clone()
        .multiplyScalar(Math.cos(th))
        .add(f.clone().multiplyScalar(Math.cos(phi) * Math.sin(th)))
        .add(sd.clone().multiplyScalar(Math.sin(phi) * Math.sin(th)));
    const at = (d: THREE.Vector3, k: number) => new THREE.Vector3(d.x * radii[0] * k, d.y * radii[1] * k, d.z * radii[2] * k).add(c);
    const pos: number[] = [];
    const rows = segV + 3;
    const surface: THREE.Vector3[] = [];
    for (let iu = 0; iu <= segU; iu++) {
      const phi = (iu / segU) * Math.PI * 2;
      const e = edge(phi);
      for (let iv = 0; iv < rows; iv++) {
        let th: number;
        let k = 1;
        if (iv <= segV) th = (iv / segV) * e;
        else if (iv === segV + 1) {
          th = e + 0.035; // the rim rolls over...
          k = 0.975;
        } else {
          th = e + 0.02; // ...and tucks in toward the head
          k = 0.9;
        }
        const pt = at(dirAt(phi, th), k);
        pos.push(pt.x, pt.y, pt.z);
        if (iv <= segV && iv % 3 === 1 && iu % 2 === 0) surface.push(pt);
      }
    }
    const idx: number[] = [];
    for (let iu = 0; iu < segU; iu++) {
      for (let iv = 0; iv < rows - 1; iv++) {
        const a0 = iu * rows + iv;
        const b0 = (iu + 1) * rows + iv;
        idx.push(a0, a0 + 1, b0, b0, a0 + 1, b0 + 1);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setIndex(idx);
    // Orient the faces outward.
    geo.computeVertexNormals();
    const n = geo.attributes.normal as THREE.BufferAttribute;
    const p0 = new THREE.Vector3().fromBufferAttribute(geo.attributes.position as THREE.BufferAttribute, rows * 2 + 4);
    const n0 = new THREE.Vector3().fromBufferAttribute(n, rows * 2 + 4);
    if (n0.dot(p0.clone().sub(c)) < 0) {
      for (let i = 0; i < idx.length; i += 3) [idx[i + 1], idx[i + 2]] = [idx[i + 2], idx[i + 1]];
      geo.setIndex(idx);
      geo.computeVertexNormals();
    }
    this.add(geo, new THREE.Matrix4(), bone, color, shade);
    return surface;
  }

  /** Egg (wider at the bottom), radii at its widest. */
  egg(c: THREE.Vector3, r: { rx: number; ry: number; rz: number }, bone: BoneName, color: string, seg = 20, belly = 0.1): void {
    const pts: THREE.Vector2[] = [];
    const n = 11;
    for (let i = 0; i <= n; i++) {
      const t = -Math.PI / 2 + (Math.PI * i) / n;
      const y = Math.sin(t);
      pts.push(new THREE.Vector2(Math.max(1e-4, Math.cos(t) * (1 - belly * y)), y));
    }
    const geo = new THREE.LatheGeometry(pts, seg);
    const m = new THREE.Matrix4().compose(c, new THREE.Quaternion(), new THREE.Vector3(r.rx / (1 + belly), r.ry, r.rz / (1 + belly)));
    this.add(geo, m, bone, color, 0.14);
  }
}

/** A point and its outward normal on the head (an ellipsoid), from a yaw (left +) and pitch (up +). */
function onHead(p: Proportions, yaw: number, pitch: number, out = 0): { pos: THREE.Vector3; n: THREE.Vector3 } {
  const r = headRadii(p);
  const d = new THREE.Vector3(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));
  const pos = new THREE.Vector3(d.x * r[0], d.y * r[1], d.z * r[2]).add(p.headC);
  const n = new THREE.Vector3(d.x / r[0], d.y / r[1], d.z / r[2]).normalize();
  return { pos: pos.addScaledVector(n, out), n };
}
const headRadii = (p: Proportions): [number, number, number] => [p.headR * 1.06, p.headR, p.headR * 0.98];

/** Orientation that turns local +z to the normal (for discs and dots on a surface). */
const facing = (n: THREE.Vector3): THREE.Euler =>
  new THREE.Euler().setFromQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), n));

export interface Figure {
  mesh: THREE.SkinnedMesh;
  bones: Record<BoneName, THREE.Bone>;
  rest: Record<BoneName, THREE.Vector3>;
  p: Proportions;
  triangles: number;
}

export function buildFigure(look: FigureLook): Figure {
  const p = proportions(look.height);
  const { H, headR: r, headC } = p;
  const b = new Builder();
  const skin = look.skin;

  // --- Legs, shoes, pants.
  for (const [side, sx] of [
    ['l', 1],
    ['r', -1],
  ] as const) {
    const top = new THREE.Vector3(sx * p.leg.x, p.leg.y, 0);
    const knee = new THREE.Vector3(sx * p.leg.x, 0.09 * H, 0);
    b.capsule(top, knee, p.legR, `leg_${side}`, look.pants, 9);
    const foot = new THREE.Vector3(sx * p.leg.x, 0.034 * H, 0.03 * H);
    b.blob(foot, [0.058 * H, 0.04 * H, 0.09 * H], `foot_${side}`, look.shoes[0], 10);
    b.blob(
      foot.clone().add(new THREE.Vector3(0, -0.018 * H, 0)),
      [0.062 * H, 0.016 * H, 0.094 * H],
      `foot_${side}`,
      look.shoes[1],
      9,
      undefined,
      0.02,
    );
  }
  b.blob(new THREE.Vector3(0, p.hipY + 0.01 * H, 0), [0.125 * H, 0.075 * H, 0.095 * H], 'hips', look.pants, 12);

  // --- Torso (top), collar, details.
  const t = look.top;
  const tc = new THREE.Vector3(0, p.chestY, 0);
  b.egg(tc, p.torso, 'chest', t.color, 16, 0.12);
  // Rounded hem band at the bottom of the top.
  const hemY = p.chestY - p.torso.ry * 0.78;
  b.ring(
    new THREE.Vector3(0, hemY, 0),
    new THREE.Vector3(0, 1, 0),
    0.118 * H,
    0.022 * H,
    'chest',
    t.trim,
    18,
    Math.PI * 2,
    0,
    new THREE.Vector3(1, 0.8, 1),
  );
  // Front of the torso at a height (for things that sit on it).
  const front = (y: number) => {
    const k = (y - p.chestY) / p.torso.ry;
    return (p.torso.rz * Math.sqrt(Math.max(0, 1 - k * k)) * (1 - 0.12 * k)) / 1.12;
  };
  const collarY = p.neckY - 0.012 * H;
  if (t.kind === 'quarter_zip') {
    // White tee peeking at the neck, a soft stand-up collar, the zipper line and pull.
    b.blob(new THREE.Vector3(0, collarY - 0.012 * H, 0.05 * H), [0.03 * H, 0.022 * H, 0.02 * H], 'chest', t.inner, 10);
    b.ring(
      new THREE.Vector3(0, collarY, 0),
      new THREE.Vector3(0, 1, 0),
      0.06 * H,
      0.024 * H,
      'chest',
      t.trim,
      18,
      Math.PI * 2,
      0,
      new THREE.Vector3(1, 1.3, 1),
    );
    const zTop = collarY - 0.02 * H;
    const zBot = p.chestY + 0.02 * H;
    b.capsule(
      new THREE.Vector3(0, zTop, front(zTop) + 0.004 * H),
      new THREE.Vector3(0, zBot, front(zBot) + 0.006 * H),
      0.006 * H,
      'chest',
      t.zip ?? t.trim,
      6,
    );
    b.blob(new THREE.Vector3(0, zBot - 0.012 * H, front(zBot) + 0.012 * H), [0.01 * H, 0.016 * H, 0.006 * H], 'chest', t.zip ?? t.trim, 8);
  } else {
    // Open overshirt: the maroon shirt down the front, soft placket edges, a fold-over collar.
    const panelY = p.chestY + 0.03 * H;
    b.blob(new THREE.Vector3(0, panelY, front(panelY) - 0.028 * H), [0.05 * H, 0.15 * H, 0.04 * H], 'chest', t.inner, 16);
    for (const sx of [1, -1]) {
      const y0 = collarY - 0.02 * H;
      const y1 = hemY + 0.02 * H;
      const pts = [0, 0.33, 0.66, 1].map((k) => {
        const y = y0 + (y1 - y0) * k;
        return new THREE.Vector3(sx * (0.05 * H + 0.004 * H * k), y, front(y) - 0.001 * H);
      });
      for (let i = 0; i < pts.length - 1; i++) b.capsule(pts[i], pts[i + 1], 0.011 * H, 'chest', t.trim, 6);
    }
    // Fold collar around the neck, open at the front.
    b.ring(
      new THREE.Vector3(0, collarY - 0.006 * H, -0.004 * H),
      new THREE.Vector3(0, 1, 0),
      0.066 * H,
      0.02 * H,
      'chest',
      t.trim,
      22,
      Math.PI * 1.6,
      Math.PI * 1.7,
      new THREE.Vector3(1, 1, 0.9),
    );
  }
  if (look.chain) {
    // A thin chain hanging in a U on the shirt (on the maroon panel when there is one).
    const bottom = collarY - 0.075 * H;
    const panelY = p.chestY + 0.03 * H;
    const surfaceZ = (y: number) => {
      if (t.kind !== 'overshirt') return front(y);
      const k = (y - panelY) / (0.15 * H);
      return front(panelY) - 0.028 * H + 0.04 * H * Math.sqrt(Math.max(0, 1 - k * k));
    };
    b.ring(
      new THREE.Vector3(0, bottom + 0.042 * H, surfaceZ(bottom) + 0.003 * H),
      new THREE.Vector3(0, 0.3, 1),
      0.042 * H,
      0.0032 * H,
      'chest',
      look.chain,
      18,
      Math.PI,
      Math.PI,
      new THREE.Vector3(1, 1, 1),
    );
  }

  // --- Arms and hands (sleeves in the top color, a soft cuff).
  for (const [side, sx] of [
    ['l', 1],
    ['r', -1],
  ] as const) {
    const sh = new THREE.Vector3(sx * p.shoulder.x, p.shoulder.y, 0);
    const wr = new THREE.Vector3(sx * (p.shoulder.x + 0.03 * H), p.shoulder.y - p.armLen, 0);
    b.capsule(sh, wr, p.armR, `arm_${side}`, t.color, 9);
    const dir = wr.clone().sub(sh).normalize();
    b.ring(wr.clone().addScaledVector(dir, -0.01 * H), dir, p.armR * 0.95, 0.012 * H, `arm_${side}`, t.trim, 10);
    const hand = wr.clone().addScaledVector(dir, 0.04 * H);
    b.blob(hand, [0.04 * H, 0.046 * H, 0.036 * H], `hand_${side}`, skin, 10);
    if (look.watch === side) {
      // Tiny silver watch just past the cuff, its face toward the front.
      const wc = wr.clone().addScaledVector(dir, 0.016 * H);
      b.ring(wc, dir, 0.03 * H, 0.008 * H, `hand_${side}`, '#d4d7dc', 14);
      b.blob(
        wc.clone().add(new THREE.Vector3(0, 0, 0.034 * H)),
        [0.017 * H, 0.017 * H, 0.008 * H],
        `hand_${side}`,
        '#eef0f3',
        10,
        undefined,
        0,
      );
    }
  }

  // --- Head: face, ears, nose, eyes, cheeks, smile.
  b.blob(headC, headRadii(p), 'head', skin, 20, undefined, 0.06);
  for (const sx of [1, -1]) {
    const ear = onHead(p, sx * 1.5, 0.0, -0.02 * r);
    b.blob(ear.pos, [0.09 * r, 0.16 * r, 0.12 * r], 'head', skin, 8, undefined, 0.04);
  }
  const nose = onHead(p, 0, -0.14, 0);
  b.blob(nose.pos, [0.075 * r, 0.065 * r, 0.06 * r], 'head', skin, 8, facing(nose.n), 0.0);
  for (const sx of [1, -1]) {
    // Dot eyes with a highlight (bound to the eyes bone, which blinks).
    const eye = onHead(p, sx * 0.3, 0.06, 0.005 * r);
    b.blob(eye.pos, [0.075 * r, 0.1 * r, 0.04 * r], 'eyes', '#2a1d18', 12, facing(eye.n), 0);
    const hl = eye.pos
      .clone()
      .add(new THREE.Vector3(-0.025 * r * sx + 0.015 * r, 0.035 * r, 0))
      .addScaledVector(eye.n, 0.035 * r);
    b.blob(hl, [0.026 * r, 0.026 * r, 0.015 * r], 'eyes', '#ffffff', 5, facing(eye.n), 0);
    // Rosy cheeks.
    const ch = onHead(p, sx * 0.52, -0.2, -0.004 * r);
    b.blob(ch.pos, [0.13 * r, 0.085 * r, 0.03 * r], 'head', look.cheeks, 8, facing(ch.n), 0);
  }

  // Beard (Aayush): a cap around the jaw from below, up to just under the nose, along the jaw to the ears.
  const hr = headRadii(p);
  const out = (k: number): [number, number, number] => [hr[0] * k, hr[1] * k, hr[2] * k];
  if (look.beard) {
    b.cap(
      headC,
      out(1.055),
      new THREE.Vector3(0, -1, 0.42),
      (phi) => 0.6 + 0.12 * Math.cos(phi) ** 2 * (Math.cos(phi) > 0 ? 1 : 0) + 0.62 * Math.sin(phi) ** 2,
      'head',
      look.beard,
      28,
      6,
      0.1,
    );
  }
  if (look.beard) {
    // A soft mustache over the smile.
    const mu = onHead(p, 0, -0.235, 0.02 * r);
    b.blob(mu.pos, [0.24 * r, 0.075 * r, 0.06 * r], 'head', look.beard, 10, facing(mu.n), 0.05);
  }
  // Smile.
  {
    const m = onHead(p, 0, -0.36, 0.01 * r);
    const geoArc = new THREE.TorusGeometry(0.13 * r, 0.026 * r, 5, 12, Math.PI * 0.75);
    geoArc.rotateZ(Math.PI + Math.PI * 0.125);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), m.n);
    b.add(
      geoArc,
      new THREE.Matrix4().compose(m.pos.clone().add(new THREE.Vector3(0, 0.07 * r, 0)), q, new THREE.Vector3(1, 0.8, 1)),
      'head',
      '#8a3f36',
      0,
    );
  }

  // Hair: a cap over the top and back with a soft hairline (front higher, down to the nape at the back), then a
  // swept-up wave at the front, or small curls close to the head.
  const hairAxis = new THREE.Vector3(0, 1, -0.16);
  if (look.hair.kind === 'swept') {
    b.cap(
      headC,
      out(1.075),
      hairAxis,
      (phi) => 1.42 - 0.47 * Math.cos(phi) + 0.05 * Math.sin(phi * 5) * Math.max(0, Math.cos(phi)),
      'head',
      look.hair.color,
      30,
      7,
      0.12,
    );
    // Waves: soft rolls along the front hairline, swept up and back.
    for (const [yaw, pitch, s, lean] of [
      [-0.4, 0.74, 0.25, 0.25],
      [0.02, 0.8, 0.3, 0],
      [0.42, 0.75, 0.26, -0.25],
    ]) {
      const w = onHead(p, yaw, pitch, 0.03 * r);
      b.blob(w.pos, [s * r * 1.3, s * r * 0.7, s * r * 1.0], 'head', look.hair.color, 10, new THREE.Euler(-0.55, yaw * 0.7, lean), 0.12);
    }
  } else {
    const edge = (phi: number) => 1.5 - 0.45 * Math.cos(phi);
    b.cap(headC, out(1.04), hairAxis, edge, 'head', look.hair.color, 28, 7, 0.12);
    // Curls: small soft balls spread evenly over the cap (a fibonacci spiral), close to the head.
    const a = hairAxis.clone().normalize();
    const f = new THREE.Vector3(0, 0, 1).addScaledVector(a, -a.z).normalize();
    const sd = new THREE.Vector3().crossVectors(a, f);
    const N = 72;
    let k = 0;
    for (let i = 0; i < N; i++) {
      const z = 1 - (2 * (i + 0.5)) / N;
      const th = Math.acos(z);
      const phi = i * 2.39996;
      if (th > edge(phi) - 0.14) continue;
      const d = a
        .clone()
        .multiplyScalar(Math.cos(th))
        .add(f.clone().multiplyScalar(Math.cos(phi) * Math.sin(th)))
        .add(sd.clone().multiplyScalar(Math.sin(phi) * Math.sin(th)));
      const o = out(1.045);
      const pt = new THREE.Vector3(d.x * o[0], d.y * o[1], d.z * o[2]).add(headC);
      const s = 0.12 + 0.025 * Math.sin(k++ * 7.1);
      b.blob(pt, [s * r, s * r, s * r], 'head', look.hair.color, 6, undefined, 0.15);
    }
  }

  // Glasses (Aayush): thick round frames, a bridge, temples back to the ears.
  if (look.glasses) {
    const g = look.glasses;
    const eyes = [1, -1].map((sx) => onHead(p, sx * 0.3, 0.06, 0.09 * r));
    for (const e of eyes) b.ring(e.pos, e.n, 0.2 * r, 0.045 * r, 'head', g, 18);
    b.capsule(
      eyes[0].pos.clone().add(new THREE.Vector3(-0.2 * r, 0.03 * r, 0)),
      eyes[1].pos.clone().add(new THREE.Vector3(0.2 * r, 0.03 * r, 0)),
      0.035 * r,
      'head',
      g,
      6,
    );
    for (const [i, sx] of [
      [0, 1],
      [1, -1],
    ] as const) {
      const a = eyes[i].pos.clone().add(new THREE.Vector3(sx * 0.19 * r, 0.03 * r, -0.02 * r));
      const ear = onHead(p, sx * 1.35, 0.06, 0.03 * r).pos;
      b.capsule(a, ear, 0.03 * r, 'head', g, 6);
    }
  }

  // --- Rig.
  const rest = restPositions(p);
  const bones = {} as Record<BoneName, THREE.Bone>;
  for (const name of BONES) {
    const bone = new THREE.Bone();
    bone.name = name;
    bones[name] = bone;
  }
  for (const name of BONES) {
    const parent = PARENT[name];
    const world = rest[name];
    if (parent) {
      bones[parent].add(bones[name]);
      bones[name].position.copy(world.clone().sub(rest[parent]));
    } else bones[name].position.copy(world);
  }
  const geo = mergeGeometries(
    b.parts.map((pt) => pt.geo),
    false,
  )!;
  geo.computeBoundingSphere();
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.85,
    metalness: 0,
  });
  const mesh = new THREE.SkinnedMesh(geo, mat);
  mesh.add(bones.root);
  mesh.updateMatrixWorld(true);
  mesh.bind(new THREE.Skeleton(BONES.map((n) => bones[n])));
  mesh.frustumCulled = false;
  const triangles = (geo.index ? geo.index.count : geo.attributes.position.count) / 3;
  return { mesh, bones, rest, p, triangles };
}
