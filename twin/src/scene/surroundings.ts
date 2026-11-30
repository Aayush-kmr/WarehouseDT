// The lot around the warehouse, in the same cozy style: a grass yard that fades softly into the
// background, a concrete apron and short driveway out of the garage door to a quiet street, round
// low-poly trees and bushes, a low hedge, a warm street lamp, a mailbox and a bike by the wall.
// Seven draw calls: everything is merged with vertex colors or instanced. It is scenery only: not in
// anchors, picking, occluders, shadows or the floor reflection.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Layout } from '../types';
import { P } from './coords';
import { lightPool } from './fx';

/** Fade from the building's walls: fully there within 8 m, gone by 24 m (a soft diorama edge). */
const FADE = { from: 8, to: 24 };

export interface Surroundings {
  root: THREE.Group;
  /** Glowing street lamp head (for bloom). */
  glow: THREE.Mesh;
  /** Trees, bushes, hedge and props: what adaptive quality hides before it lowers the resolution. */
  detail: THREE.Object3D[];
  /** Counts for the report and tests. */
  stats: { trees: number; bushes: number; hedges: number; drawCalls: number };
}

type Rect = [number, number, number, number]; // layout x0, z0, x1, z1

export function buildSurroundings(layout: Layout): Surroundings {
  const { width: W, length: L } = layout.building;
  const root = new THREE.Group();
  root.name = 'surroundings';
  const door = layout.openings.find((o) => o.id === 'garage_door');
  const dx0 = door?.from ?? 0.6;
  const dx1 = door?.to ?? 6.6;
  const dmid = (dx0 + dx1) / 2;

  // --- Ground: grass, concrete, curb, asphalt, lane dashes (one draw, painted in this order) ------
  const flats: THREE.BufferGeometry[] = [];
  const flat = (r: Rect, hex: number, y: number) => {
    const g = new THREE.PlaneGeometry(r[2] - r[0], r[3] - r[1]);
    g.rotateX(-Math.PI / 2);
    g.translate((r[0] + r[2]) / 2, y, -(r[1] + r[3]) / 2);
    flats.push(paint(g, hex));
  };
  const M = FADE.to + 2;
  flat([-M, -M, W + M, L + M], 0x334129, -0.045); // grass
  flat([dx0 - 0.4, -2.6, dx1 + 0.4, 0], 0x9b978f, -0.04); // apron
  flat([dmid - 2.2, -6.6, dmid + 2.2, -2.6], 0x918d86, -0.04); // driveway
  flat([-M, -8.2, W + M, -6.6], 0x86837d, -0.04); // sidewalk
  flat([-M, -8.36, W + M, -8.2], 0xaaa69e, -0.04); // curb
  flat([-M, -14.6, W + M, -8.36], 0x2f3236, -0.04); // street
  for (let x = -M; x < W + M; x += 3.2) flat([x, -11.56, x + 1.6, -11.4], 0xc9b26e, -0.04); // lane dashes
  const ground = new THREE.Mesh(mergeGeometries(flats, false)!, groundMaterial(W, L));
  ground.name = 'lot_ground';
  ground.renderOrder = -4;
  root.add(ground);

  // --- Trees, bushes and the hedge: instanced, one tint each -----------------------------------------
  const leafy = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, flatShading: true });
  const blob = new THREE.IcosahedronGeometry(1, 1);
  const trees: [number, number, number][] = [
    [-3.6, 2.5, 1.9],
    [-4.2, 11.5, 2.2],
    [-3.2, 20.5, 1.8],
    [15.6, 3.2, 2.0],
    [16.2, 13.8, 2.3],
    [15.2, 21.6, 1.8],
    [4.6, 22.6, 2.1],
    [10.8, 23.2, 1.7],
  ];
  const bushes: [number, number, number][] = [
    [-0.9, 6.0, 0.7],
    [-1.1, 15.2, 0.8],
    [-0.7, 9.4, 0.55],
    [13.1, 8.2, 0.75],
    [13.0, 16.6, 0.65],
    [dx1 + 1.1, -0.9, 0.6],
    [W - 0.8, -1.0, 0.7],
    [dx0 - 1.2, -1.0, 0.55],
    [3.2, 19.1, 0.6],
    [8.8, 19.2, 0.7],
  ];
  const canopies = new THREE.InstancedMesh(blob, leafy, trees.length + bushes.length);
  canopies.name = 'lot_canopies';
  const trunks = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.11, 0.16, 1, 7), leafy, trees.length);
  trunks.name = 'lot_trunks';
  const m = new THREE.Matrix4();
  const c = new THREE.Color();
  const jit = (i: number, k: number) => fract(Math.sin(i * 12.9898 + k * 78.233) * 43758.5453);
  trees.forEach(([x, z, r], i) => {
    const trunkH = 1.3 + r * 0.35;
    m.makeScale(1, trunkH, 1).setPosition(P(x, trunkH / 2, z));
    trunks.setMatrixAt(i, m);
    trunks.setColorAt(i, c.setHex(0x5b4332));
    m.compose(P(x, trunkH + r * 0.8, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, jit(i, 1) * 3, 0)), new THREE.Vector3(r, r * 1.12, r));
    canopies.setMatrixAt(i, m);
    canopies.setColorAt(i, c.setHex(jit(i, 2) > 0.5 ? 0x4f6c42 : 0x435d3a).multiplyScalar(0.9 + 0.2 * jit(i, 3)));
  });
  bushes.forEach(([x, z, r], j) => {
    const i = trees.length + j;
    m.compose(P(x, r * 0.55, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, jit(i, 1) * 3, 0)), new THREE.Vector3(r * 1.2, r * 0.8, r));
    canopies.setMatrixAt(i, m);
    canopies.setColorAt(i, c.setHex(0x557146).multiplyScalar(0.85 + 0.25 * jit(i, 3)));
  });

  // Low hedge around the lot, open at the driveway: rounded blocks in a row.
  const hedgeGeo = roundedBlock();
  const runs: [number, number, number, number][] = [
    [-6, -6.0, dmid - 2.6, -6.0], // front, left of the driveway
    [dmid + 2.6 + 1.2, -6.0, W + 6, -6.0], // front, right of the driveway (past the mailbox)
    [-6, -6.0, -6, L + 6], // left side
    [W + 6, -6.0, W + 6, L + 6], // right side
    [-6, L + 6, W + 6, L + 6], // back
  ];
  const spots: THREE.Vector3[] = [];
  for (const [x0, z0, x1, z1] of runs) {
    const len = Math.hypot(x1 - x0, z1 - z0);
    const n = Math.max(1, Math.round(len / 0.95));
    for (let k = 0; k <= n; k++) spots.push(new THREE.Vector3(x0 + ((x1 - x0) * k) / n, x1 === x0 ? 1 : 0, z0 + ((z1 - z0) * k) / n));
  }
  const hedge = new THREE.InstancedMesh(hedgeGeo, leafy, spots.length);
  hedge.name = 'lot_hedge';
  spots.forEach((s, i) => {
    const along = s.y === 1; // runs along z
    m.compose(P(s.x, 0.32, s.z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, along ? Math.PI / 2 : 0, 0)), new THREE.Vector3(1.05, 0.64 + 0.08 * jit(i, 5), 0.62));
    hedge.setMatrixAt(i, m);
    hedge.setColorAt(i, c.setHex(0x45603a).multiplyScalar(0.88 + 0.2 * jit(i, 6)));
  });
  root.add(canopies, trunks, hedge);

  // --- Street lamp, mailbox and bike: one merged, vertex-colored mesh ----------------------------------
  const parts: THREE.BufferGeometry[] = [];
  const add = (g: THREE.BufferGeometry, hex: number, mtx: THREE.Matrix4) => parts.push(paint(g.applyMatrix4(mtx), hex));
  const at = (x: number, y: number, z: number, rx = 0, ry = 0, rz = 0) => new THREE.Matrix4().compose(P(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(1, 1, 1));
  // Street lamp on the sidewalk, right of the driveway, arm reaching over the street.
  const lamp = { x: dmid + 4.4, z: -7.3, h: 3.9 };
  add(new THREE.CylinderGeometry(0.05, 0.08, lamp.h, 10), 0x2c2f34, at(lamp.x, lamp.h / 2, lamp.z));
  add(new THREE.CylinderGeometry(0.16, 0.2, 0.3, 10), 0x2c2f34, at(lamp.x, 0.15, lamp.z));
  add(new THREE.CylinderGeometry(0.035, 0.035, 0.9, 8), 0x2c2f34, at(lamp.x, lamp.h - 0.05, lamp.z - 0.45, Math.PI / 2));
  add(new THREE.ConeGeometry(0.26, 0.22, 12, 1, true), 0x2c2f34, at(lamp.x, lamp.h - 0.08, lamp.z - 0.9));
  // Mailbox on a post at the end of the driveway.
  const mb = { x: dmid + 2.9, z: -6.1 };
  add(new THREE.BoxGeometry(0.08, 1.0, 0.08), 0x6b4d36, at(mb.x, 0.5, mb.z));
  add(new THREE.BoxGeometry(0.26, 0.26, 0.48), 0x9c4a36, at(mb.x, 1.1, mb.z));
  add(new THREE.CylinderGeometry(0.13, 0.13, 0.48, 12, 1, false, 0, Math.PI), 0x9c4a36, at(mb.x, 1.23, mb.z, Math.PI / 2, 0, -Math.PI / 2));
  add(new THREE.BoxGeometry(0.02, 0.16, 0.05), 0xe0b648, at(mb.x + 0.14, 1.22, mb.z + 0.12));
  // A bike leaning on the front wall, right of the garage door.
  const bk = { x: Math.min(W - 1.4, dx1 + 3.0), z: -0.42 };
  const lean = -0.12; // top toward the wall
  for (const ox of [-0.52, 0.52]) {
    add(new THREE.TorusGeometry(0.33, 0.025, 6, 20), 0x1f2125, at(bk.x + ox, 0.34, bk.z, 0, 0, 0).premultiply(new THREE.Matrix4().makeRotationX(0)).multiply(new THREE.Matrix4().makeRotationX(lean)));
  }
  const tube = (a: [number, number], b: [number, number], hex: number, r = 0.022) => {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const g = new THREE.CylinderGeometry(r, r, len, 6);
    const ang = Math.atan2(b[1] - a[1], b[0] - a[0]) - Math.PI / 2;
    add(g, hex, at(bk.x + (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, bk.z, lean, 0, ang));
  };
  const teal = 0x3e8088;
  tube([-0.52, 0.34], [-0.05, 0.36], teal); // chain stay
  tube([-0.05, 0.36], [-0.12, 0.82], teal); // seat tube
  tube([-0.12, 0.8], [0.4, 0.8], teal); // top tube
  tube([-0.05, 0.36], [0.4, 0.78], teal); // down tube
  tube([0.52, 0.34], [0.38, 0.95], teal); // fork
  tube([-0.52, 0.34], [-0.12, 0.8], teal); // seat stay
  tube([0.3, 0.98], [0.5, 0.98], 0x1f2125, 0.02); // bars
  tube([-0.22, 0.86], [-0.02, 0.86], 0x6b4d36, 0.035); // saddle
  const props = new THREE.Mesh(mergeGeometries(parts, false)!, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0.15 }));
  props.name = 'lot_props';
  root.add(props);

  // Warm lamp head and its pool of light on the sidewalk and street.
  const glow = new THREE.Mesh(new THREE.SphereGeometry(0.13, 14, 10), new THREE.MeshStandardMaterial({ color: 0x2a2018, emissive: 0xffb45c, emissiveIntensity: 7 }));
  glow.position.copy(P(lamp.x, lamp.h - 0.2, lamp.z - 0.9));
  glow.name = 'lot_lamp';
  const pool = lightPool(7.5, 7.5);
  pool.position.copy(P(lamp.x, -0.03, lamp.z - 0.9));
  pool.material.color.setRGB(1, 0.62, 0.28).multiplyScalar(0.42);
  pool.name = 'lot_lamp_pool';
  pool.renderOrder = -3;
  root.add(glow, pool);

  root.traverse((o) => {
    o.userData.scenery = true;
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh) {
      mesh.castShadow = false;
      mesh.receiveShadow = false;
    }
  });
  for (const inst of [canopies, trunks, hedge]) {
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    inst.computeBoundingSphere();
  }
  return { root, glow, detail: [canopies, trunks, hedge, props], stats: { trees: trees.length, bushes: bushes.length, hedges: spots.length, drawCalls: 7 } };
}

const fract = (x: number) => x - Math.floor(x);

/** Vertex colors (linear) on a geometry with position and normal only, so parts merge. */
function paint(g: THREE.BufferGeometry, hex: number): THREE.BufferGeometry {
  const out = g.index ? g.toNonIndexed() : g;
  for (const name of Object.keys(out.attributes)) if (name !== 'position' && name !== 'normal') out.deleteAttribute(name);
  const col = new THREE.Color(hex);
  const n = out.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) col.toArray(arr, i * 3);
  out.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return out;
}

/** A unit block with soft, rounded corners (a trimmed hedge). */
function roundedBlock(): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(1, 1, 1, 3, 3, 3);
  const p = g.attributes.position as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const s = v.clone().normalize().multiplyScalar(0.62);
    v.lerp(s, 0.35);
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.deleteAttribute('uv');
  g.computeVertexNormals();
  return g;
}

/**
 * The lot's ground: vertex colors, darkened near the walls (soft contact), faded to nothing with the
 * distance from the building so the model still reads as a diorama on the background.
 */
function groundMaterial(W: number, L: number): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, transparent: true, depthWrite: false });
  const u = { uLotBox: { value: new THREE.Vector4(0, -L, W, 0) }, uLotFade: { value: new THREE.Vector2(FADE.from, FADE.to) } };
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, u);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vLotXZ;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvLotXZ = (modelMatrix * vec4(transformed, 1.0)).xz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vLotXZ;\nuniform vec4 uLotBox;\nuniform vec2 uLotFade;')
      .replace(
        '#include <alphamap_fragment>',
        /* glsl */ `#include <alphamap_fragment>
        {
          vec2 lo = uLotBox.xy;
          vec2 hi = uLotBox.zw;
          vec2 q = max(max(lo - vLotXZ, vLotXZ - hi), 0.0);
          float d = length(q);
          if (d >= uLotFade.y) discard; // fully faded: skip the lighting (it would add nothing)
          diffuseColor.a *= 1.0 - smoothstep(uLotFade.x, uLotFade.y, d);
          diffuseColor.rgb *= mix(0.55, 1.0, smoothstep(0.0, 1.6, d));
        }`,
      );
  };
  mat.customProgramCacheKey = () => 'lot_ground';
  return mat;
}
