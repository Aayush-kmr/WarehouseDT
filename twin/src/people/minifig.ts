// Toy brick figures (design.md 11.1): our own take on a building-toy figure. Cylinder head with a stud and a
// printed face, trapezoid torso with printed clothes, arms that swing at the shoulder, claw hands that roll at
// the wrist, block legs that swing at the hip, molded hair. Glossy plastic, small bevels. No brand marks.
//
// Built in code in figure units (U, the figure is 39.6 U tall), scaled to the person's height. One skinned mesh
// with rigid parts on a 10-bone rig, one material, one texture per person: the prints (face, torso front and
// back, leg fronts) and flat color swatches for everything else, all drawn as distance fields (no canvas).
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { computedTexture } from '../scene/fx';
import type { AvatarBody, Pose, Socket } from './bodies';

export interface MinifigLook {
  height: number;
  skin: string;
  hair: { kind: 'swept' | 'curly'; color: string };
  face: { glasses?: string; beard?: string; brows: string };
  torso: {
    kind: 'quarter_zip' | 'overshirt';
    color: string;
    trim: string;
    inner: string;
    pull?: string;
    chain?: string;
  };
  pants: string;
  shoes: { color: string; sole: string; print: boolean };
}

const FIG_U = 39.6;
const BONES = ['root', 'hips', 'chest', 'head', 'arm_l', 'hand_l', 'arm_r', 'hand_r', 'leg_l', 'leg_r'] as const;
type Bone = (typeof BONES)[number];
const PARENT: Record<Bone, Bone | null> = {
  root: null,
  hips: 'root',
  chest: 'hips',
  head: 'chest',
  arm_l: 'chest',
  hand_l: 'arm_l',
  arm_r: 'chest',
  hand_r: 'arm_r',
  leg_l: 'hips',
  leg_r: 'hips',
};

// Joints in U (y up, the figure faces +z).
const HEAD_BASE = 28.6;
const HEAD_H = 9.4;
const HEAD_R = 5.1;
const SHOULDER = new THREE.Vector3(6.2, 25.0, 0);
const WRIST = new THREE.Vector3(8.4, 18.3, 2.4);
const HIP_Y = 12.0;
const LEG_X = 3.95;
const JOINTS: Record<Bone, THREE.Vector3> = {
  root: new THREE.Vector3(0, 0, 0),
  hips: new THREE.Vector3(0, HIP_Y, 0),
  chest: new THREE.Vector3(0, 15.2, 0),
  head: new THREE.Vector3(0, HEAD_BASE, 0),
  arm_l: SHOULDER.clone(),
  hand_l: WRIST.clone(),
  arm_r: new THREE.Vector3(-SHOULDER.x, SHOULDER.y, SHOULDER.z),
  hand_r: new THREE.Vector3(-WRIST.x, WRIST.y, WRIST.z),
  leg_l: new THREE.Vector3(LEG_X, HIP_Y, 0),
  leg_r: new THREE.Vector3(-LEG_X, HIP_Y, 0),
};

// --- Texture layout (u, v in 0..1, v up) ---------------------------------------------------------------------
const TEX = 512;
const FACE = { u0: 0, v0: 0.5, u1: 1, v1: 1 };
const TORSO_F = { u0: 0, v0: 0.25, u1: 0.5, v1: 0.5 };
const TORSO_B = { u0: 0.5, v0: 0.25, u1: 1, v1: 0.5 };
const LEG = { u0: 0, v0: 0.125, u1: 0.25, v1: 0.25 };
const TORSO_X = 8.6; // half width incl. bevel (print space)
const TORSO_Y0 = 14.5;
const TORSO_Y1 = 27.9;
const LEG_W = 7.2;
const LEG_H = 12.6;
const HEAD_C = 2 * Math.PI * HEAD_R;

type UVMode =
  | { kind: 'swatch'; color: string }
  | { kind: 'head'; cap: string }
  | { kind: 'torso'; side: string }
  | { kind: 'leg'; side: string; cx: number };

class Palette {
  colors: string[] = [];
  index(c: string): number {
    let i = this.colors.indexOf(c);
    if (i < 0) {
      i = this.colors.length;
      this.colors.push(c);
    }
    return i;
  }
  /** Swatch cells: row 0 at v 0..0.125 (8 cells), row 1 at v 0.125..0.25 from u 0.25 (6 cells). */
  uv(c: string): [number, number] {
    const i = this.index(c);
    if (i < 8) return [(i + 0.5) / 8, 0.0625];
    const j = i - 8;
    if (j >= 6) throw new Error('minifig palette full');
    return [0.25 + (j + 0.5) * (0.75 / 6), 0.1875];
  }
  cell(u: number, v: number): string | undefined {
    if (v < 0.125) return this.colors[Math.floor(u * 8)];
    if (v < 0.25 && u >= 0.25) return this.colors[8 + Math.floor((u - 0.25) / (0.75 / 6))];
    return undefined;
  }
}

class Builder {
  parts: THREE.BufferGeometry[] = [];
  constructor(readonly palette: Palette) {}

  add(geo: THREE.BufferGeometry, m: THREE.Matrix4, bone: Bone, mode: UVMode): void {
    if (!geo.attributes.normal) geo.computeVertexNormals();
    let g = geo.index ? geo.toNonIndexed() : geo.clone();
    g.applyMatrix4(m);
    const pos = g.attributes.position as THREE.BufferAttribute;
    const nor = g.attributes.normal as THREE.BufferAttribute;
    const uv = new Float32Array(pos.count * 2);
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const c = new THREE.Vector3();
    const fn = new THREE.Vector3();
    for (let t = 0; t < pos.count; t += 3) {
      a.fromBufferAttribute(pos, t);
      b.fromBufferAttribute(pos, t + 1);
      c.fromBufferAttribute(pos, t + 2);
      // Which way the triangle faces: its vertex normals (three computes them outward).
      fn.fromBufferAttribute(nor, t)
        .add(new THREE.Vector3().fromBufferAttribute(nor, t + 1))
        .add(new THREE.Vector3().fromBufferAttribute(nor, t + 2))
        .normalize();
      const tri = [a, b, c];
      let us: [number, number][] = [];
      if (mode.kind === 'swatch') us = tri.map(() => this.palette.uv(mode.color));
      else if (mode.kind === 'head') {
        if (Math.abs(fn.y) > 0.75) us = tri.map(() => this.palette.uv(mode.cap));
        else {
          // Around the head: u 0.5 at the front, unwrapped per triangle across the seam at the back.
          const raw = tri.map((p) => 0.5 + Math.atan2(p.x, p.z) / (Math.PI * 2));
          const ref = raw[0];
          us = tri.map((p, k) => {
            let u = raw[k];
            if (u - ref > 0.5) u -= 1;
            if (ref - u > 0.5) u += 1;
            const v = (p.y - HEAD_BASE) / HEAD_H;
            return [FACE.u0 + u * (FACE.u1 - FACE.u0), FACE.v0 + Math.min(1, Math.max(0, v)) * (FACE.v1 - FACE.v0) * 0.999];
          });
        }
      } else if (mode.kind === 'torso') {
        if (Math.abs(fn.z) > 0.55) {
          const r = fn.z > 0 ? TORSO_F : TORSO_B;
          us = tri.map((p) => {
            const x = fn.z > 0 ? p.x : -p.x;
            const u = 0.5 + x / (2 * TORSO_X);
            const v = (p.y - TORSO_Y0) / (TORSO_Y1 - TORSO_Y0);
            return [r.u0 + clamp01(u) * (r.u1 - r.u0), r.v0 + clamp01(v) * (r.v1 - r.v0)];
          });
        } else us = tri.map(() => this.palette.uv(mode.side));
      } else {
        if (fn.z > 0.55)
          us = tri.map((p) => [
            LEG.u0 + clamp01(0.5 + (p.x - mode.cx) / LEG_W) * (LEG.u1 - LEG.u0),
            LEG.v0 + clamp01(p.y / LEG_H) * (LEG.v1 - LEG.v0),
          ]);
        else us = tri.map(() => this.palette.uv(mode.side));
      }
      us.forEach(([u, v], k) => {
        uv[(t + k) * 2] = u;
        uv[(t + k) * 2 + 1] = v;
      });
    }
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    const si = new Uint16Array(pos.count * 4);
    const sw = new Float32Array(pos.count * 4);
    const bi = BONES.indexOf(bone);
    for (let i = 0; i < pos.count; i++) {
      si[i * 4] = bi;
      sw[i * 4] = 1;
    }
    g.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4));
    g.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
    for (const k of Object.keys(g.attributes))
      if (!['position', 'normal', 'uv', 'skinIndex', 'skinWeight'].includes(k)) g.deleteAttribute(k);
    this.parts.push(g);
    g = undefined as unknown as THREE.BufferGeometry;
  }

  box(c: THREE.Vector3, size: [number, number, number], radius: number, bone: Bone, mode: UVMode, seg = 1): void {
    this.add(
      new RoundedBoxGeometry(size[0], size[1], size[2], seg, radius),
      new THREE.Matrix4().makeTranslation(c.x, c.y, c.z),
      bone,
      mode,
    );
  }

  lathe(profile: [number, number][], y0: number, seg: number, bone: Bone, mode: UVMode): void {
    const geo = new THREE.LatheGeometry(
      profile.map(([r, y]) => new THREE.Vector2(r, y)),
      seg,
    );
    this.add(geo, new THREE.Matrix4().makeTranslation(0, y0, 0), bone, mode);
  }

  cylinderX(c: THREE.Vector3, r: number, len: number, bone: Bone, mode: UVMode, seg = 16): void {
    const geo = new THREE.CylinderGeometry(r, r, len, seg, 1);
    this.add(
      geo,
      new THREE.Matrix4().compose(c, new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, Math.PI / 2)), new THREE.Vector3(1, 1, 1)),
      bone,
      mode,
    );
  }

  sphere(c: THREE.Vector3, r: [number, number, number], bone: Bone, mode: UVMode, seg = 12, rot?: THREE.Euler): void {
    const geo = new THREE.SphereGeometry(1, seg, Math.max(4, Math.round(seg * 0.6)));
    this.add(
      geo,
      new THREE.Matrix4().compose(c, new THREE.Quaternion().setFromEuler(rot ?? new THREE.Euler()), new THREE.Vector3(...r)),
      bone,
      mode,
    );
  }

  tube(points: THREE.Vector3[], r: number, bone: Bone, mode: UVMode, radial = 12): void {
    const curve = new THREE.CatmullRomCurve3(points);
    this.add(new THREE.TubeGeometry(curve, 6, r, radial, false), new THREE.Matrix4(), bone, mode);
  }

  ring(c: THREE.Vector3, axis: THREE.Vector3, R: number, tube: number, bone: Bone, mode: UVMode, arc: number, spin: number): void {
    const geo = new THREE.TorusGeometry(R, tube, 7, 12, arc);
    geo.rotateZ(spin);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), axis.clone().normalize());
    this.add(geo, new THREE.Matrix4().compose(c, q, new THREE.Vector3(1, 1, 1)), bone, mode);
  }

  /**
   * Molded hair: a rounded-box dome (superellipse in profile) around the head's axis, down to an edge angle that
   * changes around the head (`edge(phi)`, phi 0 at the front), with a rim that rolls in under itself.
   */
  hairShell(
    c: THREE.Vector3,
    rx: number,
    ry: number,
    rz: number,
    n: number,
    edge: (phi: number) => number,
    bone: Bone,
    mode: UVMode,
    segU = 28,
    segV = 8,
  ): (phi: number, th: number, out?: number) => THREE.Vector3 {
    const se = (th: number) => {
      const s = Math.sin(th);
      const co = Math.cos(th);
      return [Math.sign(s) * Math.pow(Math.abs(s), 2 / n), Math.sign(co) * Math.pow(Math.abs(co), 2 / n)];
    };
    const at = (phi: number, th: number, k = 1) => {
      const [hs, vs] = se(th);
      return new THREE.Vector3(Math.sin(phi) * hs * rx * k, vs * ry * k, Math.cos(phi) * hs * rz * k).add(c);
    };
    const rows = segV + 3;
    const pos: number[] = [];
    for (let iu = 0; iu <= segU; iu++) {
      const phi = (iu / segU) * Math.PI * 2;
      const e = edge(phi);
      for (let iv = 0; iv < rows; iv++) {
        let th = (iv / segV) * e;
        let k = 1;
        if (iv === segV + 1) {
          th = e + 0.03;
          k = 0.97;
        } else if (iv === segV + 2) {
          th = e + 0.015;
          k = 0.88;
        }
        const p = at(phi, th, k);
        pos.push(p.x, p.y, p.z);
      }
    }
    const idx: number[] = [];
    for (let iu = 0; iu < segU; iu++)
      for (let iv = 0; iv < rows - 1; iv++) {
        const a0 = iu * rows + iv;
        const b0 = (iu + 1) * rows + iv;
        idx.push(a0, b0, a0 + 1, b0, b0 + 1, a0 + 1);
      }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    // Faces outward?
    const n0 = new THREE.Vector3().fromBufferAttribute(geo.attributes.normal as THREE.BufferAttribute, rows * 3 + 3);
    const p0 = new THREE.Vector3().fromBufferAttribute(geo.attributes.position as THREE.BufferAttribute, rows * 3 + 3);
    if (n0.dot(p0.clone().sub(c)) < 0) {
      for (let i = 0; i < idx.length; i += 3) [idx[i + 1], idx[i + 2]] = [idx[i + 2], idx[i + 1]];
      geo.setIndex(idx);
      geo.computeVertexNormals();
    }
    this.add(geo, new THREE.Matrix4(), bone, mode);
    return at;
  }
}

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);

export function buildMinifig(look: MinifigLook): AvatarBody {
  const pal = new Palette();
  const b = new Builder(pal);
  const sw = (color: string): UVMode => ({ kind: 'swatch', color });
  const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

  // Legs and feet (the fronts carry the leg print), the hip block, the hip joint.
  for (const [side, sx] of [
    ['l', 1],
    ['r', -1],
  ] as const) {
    const cx = sx * LEG_X;
    b.box(V(cx, 6.3, -0.3), [LEG_W, LEG_H, 6.6], 0.55, `leg_${side}`, {
      kind: 'leg',
      side: look.pants,
      cx,
    });
    b.box(V(cx, 1.5, 3.4), [LEG_W, 3.0, 1.9], 0.55, `leg_${side}`, sw(look.shoes.color));
    b.cylinderX(V(cx, HIP_Y, 0), 3.2, LEG_W - 0.3, `leg_${side}`, sw(look.pants), 16);
  }
  b.box(V(0, 13.7, -0.2), [15.6, 3.0, 7.0], 0.55, 'hips', sw(look.pants));

  // Torso: a trapezoid with soft bevels; neck.
  {
    const bev = 0.7;
    const shape = new THREE.Shape(
      [V(-7.8 + bev, bev, 0), V(7.8 - bev, bev, 0), V(5.9 - bev, 12 - bev, 0), V(-5.9 + bev, 12 - bev, 0)].map(
        (p) => new THREE.Vector2(p.x, p.y),
      ),
    );
    const depth = 6.4;
    const geo = new THREE.ExtrudeGeometry(shape, {
      depth,
      bevelEnabled: true,
      bevelThickness: bev,
      bevelSize: bev,
      bevelSegments: 2,
      curveSegments: 1,
    });
    b.add(geo, new THREE.Matrix4().makeTranslation(0, 15.2, -depth / 2), 'chest', { kind: 'torso', side: look.torso.color });
    b.lathe(
      [
        [0, 0],
        [2.7, 0],
        [2.7, 1.6],
        [0, 1.6],
      ],
      27.1,
      16,
      'chest',
      sw(look.torso.color),
    );
  }

  // Arms (swing at the shoulder) and claw hands (roll at the wrist).
  for (const [side, sx] of [
    ['l', 1],
    ['r', -1],
  ] as const) {
    const sh = V(sx * SHOULDER.x, SHOULDER.y, SHOULDER.z);
    const wr = V(sx * WRIST.x, WRIST.y, WRIST.z);
    const mid1 = V(sx * 7.5, 22.6, 0.5);
    const mid2 = V(sx * 8.2, 20.1, 1.5);
    b.tube([sh.clone().add(V(sx * 0.4, 0.4, 0)), mid1, mid2, wr], 2.05, `arm_${side}`, sw(look.torso.color), 12);
    b.sphere(sh.clone().add(V(sx * 0.4, 0.4, 0)), [2.3, 2.3, 2.3], `arm_${side}`, sw(look.torso.color), 10);
    b.sphere(wr, [2.0, 2.0, 2.0], `arm_${side}`, sw(look.torso.color), 10);
    const d = wr.clone().sub(mid2).normalize();
    const wristEnd = wr.clone().addScaledVector(d, 1.5);
    b.tube([wr.clone(), wristEnd], 1.15, `hand_${side}`, sw(look.skin), 10);
    // The claw: a ring around the sideways axis, open toward the front.
    const cc = wr.clone().addScaledVector(d, 3.0);
    b.ring(cc, V(1, 0, 0), 1.6, 0.8, `hand_${side}`, sw(look.skin), Math.PI * 1.5, Math.PI * 1.25);
  }

  // Head: a rounded cylinder (the face is printed around it) with a stud.
  {
    const r = HEAD_R;
    const e = 1.35;
    const prof: [number, number][] = [[0, 0]];
    for (let i = 0; i <= 4; i++) {
      const a = -Math.PI / 2 + (i / 4) * (Math.PI / 2);
      prof.push([r - e + Math.cos(a) * e, e + Math.sin(a) * e]);
    }
    prof.push([r, HEAD_H / 2]);
    for (let i = 0; i <= 4; i++) {
      const a = (i / 4) * (Math.PI / 2);
      prof.push([r - e + Math.cos(a) * e, HEAD_H - e + Math.sin(a) * e]);
    }
    prof.push([0, HEAD_H]);
    b.lathe(prof, HEAD_BASE, 28, 'head', { kind: 'head', cap: look.skin });
    b.lathe(
      [
        [0, 0],
        [2.5, 0],
        [2.5, 1.2],
        [2.25, 1.55],
        [0, 1.6],
      ],
      HEAD_BASE + HEAD_H,
      16,
      'head',
      sw(look.skin),
    );
  }

  // Molded hair.
  const hc = V(0, HEAD_BASE + HEAD_H / 2 + 0.6, -0.15);
  if (look.hair.kind === 'swept') {
    // Short swept-up piece: the edge sits on the forehead, stops above the ears, short at the back.
    const edge = (phi: number) => 1.1 + 0.3 * (1 - Math.cos(phi)) + 0.04 * Math.sin(phi * 6) * Math.max(0, Math.cos(phi));
    b.hairShell(hc, 5.55, 6.3, 5.7, 3.4, edge, 'head', sw(look.hair.color), 30, 8);
    // The swept-up wave: rolls rising from the front hairline and leaning back.
    for (const [x, y, z, s, roll] of [
      [-2.5, 5.0, 3.1, 2.0, 0.3],
      [0.0, 5.9, 3.2, 2.35, 0],
      [2.5, 5.1, 3.0, 2.0, -0.3],
      [-1.2, 6.4, 0.8, 2.0, 0.15],
      [1.3, 6.5, 0.7, 2.0, -0.15],
    ] as const) {
      b.sphere(
        hc.clone().add(V(x, y - 0.6, z)),
        [s * 1.1, s * 0.78, s * 1.1],
        'head',
        sw(look.hair.color),
        10,
        new THREE.Euler(-0.75, 0, roll),
      );
    }
  } else {
    // Tight curly piece: a close shell covered in small packed curls.
    const edge = (phi: number) => 1.22 + 0.38 * (1 - Math.cos(phi)) * 0.5 + 0.1 * Math.sin(phi) ** 2;
    const at = b.hairShell(hc, 5.45, 5.75, 5.55, 3.0, edge, 'head', sw(look.hair.color), 28, 7);
    const N = 140;
    for (let i = 0; i < N; i++) {
      const z = 1 - (2 * (i + 0.5)) / N;
      const th = Math.acos(z);
      const phi = i * 2.39996;
      if (th > edge(phi) - 0.06) continue;
      const p = at(phi, th, 1.0);
      const s = 0.84 + 0.12 * Math.sin(i * 7.3);
      b.sphere(p, [s, s * 0.8, s], 'head', sw(look.hair.color), 5);
    }
  }

  // --- Prints.
  const tex = printTexture(look, pal);

  // --- Rig and mesh.
  const bones = {} as Record<Bone, THREE.Bone>;
  for (const n of BONES) {
    bones[n] = new THREE.Bone();
    bones[n].name = n;
  }
  for (const n of BONES) {
    const p = PARENT[n];
    if (p) {
      bones[p].add(bones[n]);
      bones[n].position.copy(JOINTS[n]).sub(JOINTS[p]);
    } else bones[n].position.copy(JOINTS[n]);
  }
  const geo = mergeGeometries(b.parts, false)!;
  geo.computeBoundingSphere();
  const material = new THREE.MeshStandardMaterial({
    map: tex,
    roughness: 0.3,
    metalness: 0,
    envMapIntensity: 0.9,
  });
  material.name = 'minifig_plastic';
  const mesh = new THREE.SkinnedMesh(geo, material);
  mesh.add(bones.root);
  mesh.updateMatrixWorld(true);
  mesh.bind(new THREE.Skeleton(BONES.map((n) => bones[n])));
  mesh.frustumCulled = false;
  const object = new THREE.Group();
  const U = look.height / FIG_U;
  object.scale.setScalar(U);
  object.add(mesh);
  const triangles = geo.attributes.position.count / 3;
  // Prop sockets: frames in meters on the bones (the figure is scaled by U).
  const sockets = new Map<Socket, THREE.Object3D>();
  const socketAt = (name: Socket, bone: Bone, at: THREE.Vector3) => {
    const o = new THREE.Object3D();
    o.name = `socket_${name}`;
    o.position.copy(at);
    o.scale.setScalar(1 / U);
    bones[bone].add(o);
    sockets.set(name, o);
  };
  for (const [side, sx] of [['l', 1], ['r', -1]] as const) {
    const wr = new THREE.Vector3(sx * WRIST.x, WRIST.y, WRIST.z);
    const mid2 = new THREE.Vector3(sx * 8.2, 20.1, 1.5);
    const claw = wr.clone().addScaledVector(wr.clone().sub(mid2).normalize(), 3.0);
    socketAt(`hand_${side}`, `hand_${side}`, claw.sub(JOINTS[`hand_${side}`]));
  }
  socketAt('hips', 'hips', new THREE.Vector3());
  socketAt('chest', 'chest', new THREE.Vector3());
  socketAt('root', 'root', new THREE.Vector3());

  return {
    object,
    mesh,
    material,
    triangles,
    height: look.height,
    headY: (HEAD_BASE + HEAD_H / 2) * U,
    hipY: HIP_Y * U,
    socket: (name: Socket) => sockets.get(name)!,
    // Seated, the thighs (3.3 U thick under the hip axis) rest on the seat.
    seatLift: (seatY: number) => seatY + 3.3 * U - HIP_Y * U,
    // Flat on the back, the torso (3.9 U deep from its middle) rests on the surface.
    lieLift: (surfaceY: number) => surfaceY + 3.9 * U,
    apply(p: Pose) {
      bones.root.position.set(0, p.lift / U, 0);
      bones.root.rotation.set(-p.lie, 0, p.sway);
      bones.chest.rotation.set(p.lean, 0, 0);
      bones.chest.scale.set(1 + 0.008 * p.breath, 1 + 0.012 * p.breath, 1 + 0.008 * p.breath);
      bones.head.rotation.set(p.headNod, p.headYaw, 0);
      bones.arm_l.rotation.set(-p.armL, 0, p.spreadL);
      bones.arm_r.rotation.set(-p.armR, 0, -p.spreadR);
      bones.hand_l.rotation.set(0, p.handL, 0);
      bones.hand_r.rotation.set(0, -p.handR, 0);
      bones.leg_l.rotation.set(-p.legL, 0, 0);
      bones.leg_r.rotation.set(-p.legR, 0, 0);
    },
  };
}

// --- Prints ----------------------------------------------------------------------------------------------------

type RGB = [number, number, number];
const hex = (h: string): RGB => {
  const n = parseInt(h.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};
const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
/** Coverage of a signed distance (negative inside), antialiased over `aa` units. */
const cover = (d: number, aa: number) => clamp01(0.5 - d / aa);
const ellipse = (x: number, y: number, cx: number, cy: number, rx: number, ry: number) =>
  (Math.hypot((x - cx) / rx, (y - cy) / ry) - 1) * Math.min(rx, ry);
const segment = (x: number, y: number, ax: number, ay: number, bx: number, by: number, r: number) => {
  const px = x - ax;
  const py = y - ay;
  const dx = bx - ax;
  const dy = by - ay;
  const h = clamp01((px * dx + py * dy) / (dx * dx + dy * dy));
  return Math.hypot(px - dx * h, py - dy * h) - r;
};
const ring = (x: number, y: number, cx: number, cy: number, R: number, w: number) => Math.abs(Math.hypot(x - cx, y - cy) - R) - w;
const roundRect = (x: number, y: number, cx: number, cy: number, hw: number, hh: number, r: number) => {
  const qx = Math.abs(x - cx) - hw + r;
  const qy = Math.abs(y - cy) - hh + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
};

function printTexture(look: MinifigLook, pal: Palette): THREE.DataTexture {
  const skin = hex(look.skin);
  const ink = hex('#1d1512');
  const white = hex('#f6f3ee');
  // Make sure every swatch color is registered before sampling (parts registered theirs while building).
  return computedTexture(
    TEX,
    TEX,
    (u, v) => {
      // Swatches.
      const swc = pal.cell(u, v);
      if (swc) return [...hex(swc), 1];
      if (v >= FACE.v0) {
        // Face, in U around the head: s along the surface from the front, y from mid-height.
        const s = (u - 0.5) * HEAD_C;
        const y = ((v - FACE.v0) / (FACE.v1 - FACE.v0)) * HEAD_H - HEAD_H / 2;
        const aa = 0.09;
        let c: RGB = skin;
        const f = look.face;
        if (f.beard) {
          // Short beard: jaw and chin below a soft line, sideburns up the sides, a mustache over the smile.
          const jaw = Math.max(ellipse(s, y, 0, -2.3, 4.5, 2.95), y + 0.55 + 0.05 * s * s);
          const burns = Math.min(segment(s, y, 4.15, -1.6, 4.45, 1.0, 0.55), segment(s, y, -4.15, -1.6, -4.45, 1.0, 0.55));
          const mus = ellipse(s, y, 0, -1.08, 1.75, 0.5);
          c = mix(c, hex(f.beard), cover(Math.min(jaw, burns, mus), aa));
          // Open smile (white) below the mustache.
          const sm = Math.max(ellipse(s, y, 0, -1.6, 1.05, 0.6), y + 1.6);
          c = mix(c, hex('#3b2420'), cover(sm - 0.0, aa));
          c = mix(c, white, cover(sm + 0.14, aa));
        } else {
          // Smile.
          const sm = Math.max(ring(s, y, 0, -0.55, 1.45, 0.17), y + 1.25);
          c = mix(c, ink, cover(sm, aa));
        }
        // Brows.
        for (const sx of [1, -1])
          c = mix(c, hex(f.brows), cover(segment(s, y, sx * 0.95, f.glasses ? 2.55 : 2.0, sx * 2.35, f.glasses ? 2.7 : 2.2, 0.24), aa));
        // Eyes with a highlight.
        for (const sx of [1, -1]) {
          c = mix(c, ink, cover(ellipse(s, y, sx * 1.65, 0.55, 0.44, 0.6), aa));
          c = mix(c, white, cover(ellipse(s, y, sx * 1.65 - 0.14, 0.78, 0.15, 0.15), aa));
        }
        if (f.glasses) {
          const g = hex(f.glasses);
          for (const sx of [1, -1]) {
            c = mix(c, g, cover(ring(s, y, sx * 1.65, 0.6, 1.32, 0.27), aa));
            c = mix(c, g, cover(segment(s, y, sx * 2.95, 0.95, sx * 6.0, 1.1, 0.2), aa));
          }
          c = mix(c, g, cover(segment(s, y, -0.38, 0.85, 0.38, 0.85, 0.2), aa));
        }
        return [...c, 1];
      }
      if (v >= TORSO_F.v0 && v < TORSO_F.v1) {
        const front = u < 0.5;
        const lu = front ? u / 0.5 : (u - 0.5) / 0.5;
        const x = (lu - 0.5) * 2 * TORSO_X;
        const y = TORSO_Y0 + ((v - TORSO_F.v0) / (TORSO_F.v1 - TORSO_F.v0)) * (TORSO_Y1 - TORSO_Y0);
        return [...torsoPrint(look, x, y, front), 1];
      }
      if (v >= LEG.v0 && v < LEG.v1 && u < LEG.u1) {
        const x = (u / LEG.u1 - 0.5) * LEG_W;
        const y = ((v - LEG.v0) / (LEG.v1 - LEG.v0)) * LEG_H;
        let c = hex(look.pants);
        const sh = look.shoes;
        // Sneakers printed on the leg fronts: the shoe, its sole, laces.
        const top = (sh.print ? 3.5 : 2.9) - 0.55 * (x / 3.6) ** 2;
        c = mix(c, hex(sh.color), cover(y - top, 0.09));
        c = mix(c, hex(sh.sole), cover(y - 0.75, 0.09));
        if (sh.print) for (const ly of [2.2, 2.8]) c = mix(c, hex('#b9b5ad'), cover(segment(x, y, -1.2, ly, 1.2, ly, 0.12), 0.09));
        return [...c, 1];
      }
      return [1, 0, 1, 1];
    },
    THREE.SRGBColorSpace,
  );
}

function torsoPrint(look: MinifigLook, x: number, y: number, front: boolean): RGB {
  const t = look.torso;
  const aa = 0.08;
  let c = hex(t.color);
  const top = TORSO_Y1 - 0.7;
  if (t.kind === 'quarter_zip') {
    // Hem band, collar.
    c = mix(c, hex(t.trim), cover(y - 15.9, aa));
    if (!front) return mix(c, hex(t.trim), cover(Math.max(Math.abs(x) - 4.2, top - 1.0 - y), aa));
    // Stand-up collar folded open into a V over the white tee, the zipper line and a tan pull.
    const vBot = 24.3;
    const vHalf = (y - vBot) * 0.62;
    const collar = Math.max(Math.abs(x) - (vHalf + 1.35), vBot - 0.7 - y, -1);
    c = mix(c, hex(t.trim), cover(Math.max(collar, Math.abs(x) - 4.6), aa));
    c = mix(c, hex(t.inner), cover(Math.max(Math.abs(x) - vHalf, vBot - y), aa));
    c = mix(c, hex('#6f7176'), cover(Math.abs(Math.abs(x) - (vHalf + 1.35)) - 0.12 + Math.max(0, vBot - 0.7 - y) * 10, aa));
    c = mix(c, hex('#55575c'), cover(segment(x, y, 0, vBot, 0, 20.6, 0.16), aa));
    c = mix(c, hex(t.pull ?? '#b98a58'), cover(roundRect(x, y, 0, 20.1, 0.42, 0.85, 0.3), aa));
    c = mix(c, hex('#6b4a2c'), cover(Math.abs(roundRect(x, y, 0, 20.1, 0.42, 0.85, 0.3)) - 0.07, aa));
    return c;
  }
  // Open overshirt over the maroon shirt, a chest pocket, the chain.
  if (!front) return mix(c, hex(t.trim), cover(Math.max(Math.abs(x) - 4.4, top - 1.1 - y), aa));
  const half = (yy: number) => 2.1 + (TORSO_Y1 - yy) * 0.06;
  c = mix(c, hex(t.inner), cover(Math.abs(x) - half(y), aa));
  for (const by of [23.6, 21.0, 18.4]) c = mix(c, hex('#3a1219'), cover(ellipse(x, y, 0, by, 0.24, 0.24), aa));
  // Overshirt edges and the fold-over collar.
  c = mix(c, hex('#4a4b52'), cover(Math.abs(Math.abs(x) - half(y)) - 0.12, aa));
  const lapel = Math.max(Math.abs(x) - half(y) - (y - 24.2) * 0.9, half(y) - Math.abs(x), 24.2 - y);
  c = mix(c, hex(t.trim), cover(lapel, aa));
  c = mix(c, hex('#4a4b52'), cover(Math.abs(lapel) - 0.1, aa));
  // Shirt collar points.
  for (const sx of [1, -1]) c = mix(c, hex('#4a1520'), cover(segment(x, y, sx * 0.6, top - 0.3, sx * 1.7, top - 1.8, 0.35), aa));
  // Pocket.
  c = mix(c, hex('#4a4b52'), cover(Math.abs(roundRect(x, y, 4.4, 22.0, 1.35, 1.25, 0.3)) - 0.1, aa));
  // Thin silver chain.
  if (t.chain) c = mix(c, hex(t.chain), cover(Math.max(ring(x, y, 0, 25.6, 2.0, 0.13), y - 25.6), aa));
  return c;
}
