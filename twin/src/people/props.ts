// Props the avatars hold or use (design.md 11.1, 11.4): Aayush's sticker laptop, a game controller, a wrench,
// a creeper board, a toolbox. Built in code, vertex colors, one shared material; each prop is one mesh that
// sits in a body socket (meters) and shows only while a move uses it.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { Prop } from './moves';
import type { Socket } from './bodies';

let material: THREE.MeshStandardMaterial | undefined;
export function propMaterial(): THREE.MeshStandardMaterial {
  material ??= new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.38, metalness: 0.05, name: 'people_props' });
  return material;
}

type Piece = [THREE.BufferGeometry, THREE.Matrix4, string];

function merge(pieces: Piece[]): THREE.BufferGeometry {
  const geos = pieces.map(([g, m, color]) => {
    const x = (g.index ? g.toNonIndexed() : g.clone()).applyMatrix4(m);
    for (const k of Object.keys(x.attributes)) if (k !== 'position' && k !== 'normal') x.deleteAttribute(k);
    const c = new THREE.Color(color);
    const n = x.attributes.position.count;
    const col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) col.set([c.r, c.g, c.b], i * 3);
    x.setAttribute('color', new THREE.BufferAttribute(col, 3));
    return x;
  });
  return mergeGeometries(geos, false)!;
}

const at = (x: number, y: number, z: number, rx = 0, ry = 0, rz = 0) =>
  new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(1, 1, 1));
const rbox = (w: number, h: number, d: number, r: number) => new RoundedBoxGeometry(w, h, d, 1, r);

/** Sticker colors on the laptop lid (a mix like his). */
const STICKERS = ['#f2c14e', '#e85d75', '#4fb3bf', '#7bc96f', '#f08a4b', '#9b7be0', '#f4f1ea', '#2f6db5', '#e94f37'];

function laptop(): THREE.BufferGeometry {
  const w = 0.34;
  const d = 0.24;
  const p: Piece[] = [
    [rbox(w, 0.02, d, 0.008), at(0, 0.01, 0), '#b9bcc2'],
    [new THREE.BoxGeometry(w * 0.86, 0.002, d * 0.5), at(0, 0.021, -0.01), '#2a2c31'],
  ];
  // Lid hinged at the far edge, opened toward the user; stickers on its outer side.
  const lid = new THREE.Matrix4().compose(new THREE.Vector3(0, 0.02, d / 2), new THREE.Quaternion().setFromEuler(new THREE.Euler(-1.85, 0, 0)), new THREE.Vector3(1, 1, 1));
  const onLid = (m: THREE.Matrix4) => lid.clone().multiply(m);
  p.push([rbox(w, 0.012, d, 0.006), onLid(at(0, 0.006, -d / 2)), '#c4c7cc']);
  p.push([new THREE.BoxGeometry(w * 0.9, 0.002, d * 0.82), onLid(at(0, 0.0125, -d / 2)), '#1b2a3a']);
  let k = 0;
  for (let i = 0; i < 4; i++)
    for (let j = 0; j < 3; j++) {
      if ((i + j) % 4 === 3) continue;
      const s = 0.045 + 0.012 * ((i * 7 + j * 3) % 3);
      const g = (i + j) % 2 ? new THREE.CylinderGeometry(s / 2, s / 2, 0.003, 14) : rbox(s, 0.003, s * 0.8, 0.008);
      p.push([g, onLid(at(-w / 2 + 0.05 + i * 0.08, -0.002, -d + 0.045 + j * 0.075, 0, (i - j) * 0.3, 0)), STICKERS[k++ % STICKERS.length]]);
    }
  return merge(p);
}

function controller(): THREE.BufferGeometry {
  return merge([
    [rbox(0.16, 0.04, 0.075, 0.018), at(0, 0, 0), '#eceef2'],
    [rbox(0.07, 0.035, 0.05, 0.015), at(0, 0.004, 0.005), '#1d1f24'],
    [new THREE.SphereGeometry(0.03, 10, 8), at(-0.065, -0.008, -0.03), '#eceef2'],
    [new THREE.SphereGeometry(0.03, 10, 8), at(0.065, -0.008, -0.03), '#eceef2'],
    [new THREE.CylinderGeometry(0.009, 0.009, 0.01, 10), at(-0.025, 0.024, 0.0), '#2a2c31'],
    [new THREE.CylinderGeometry(0.009, 0.009, 0.01, 10), at(0.025, 0.024, 0.0), '#2a2c31'],
  ]);
}

function wrench(): THREE.BufferGeometry {
  const ring = new THREE.TorusGeometry(0.022, 0.008, 6, 14, Math.PI * 1.6);
  return merge([
    [rbox(0.022, 0.2, 0.01, 0.004), at(0, -0.1, 0), '#c9ccd2'],
    [ring, at(0, -0.215, 0, 0, 0, Math.PI * 0.7), '#c9ccd2'],
  ]);
}

function creeper(): THREE.BufferGeometry {
  // Board along the body (local y), wheels underneath (toward -z, the floor once the body lies back).
  const p: Piece[] = [
    [rbox(0.42, 0.95, 0.035, 0.012), at(0, 0.82, 0), '#2a2b30'],
    [rbox(0.36, 0.86, 0.012, 0.006), at(0, 0.82, 0.02), '#b3261e'],
  ];
  for (const x of [-0.17, 0.17])
    for (const y of [0.42, 1.22]) p.push([new THREE.SphereGeometry(0.035, 10, 8), at(x, y, -0.05), '#141518']);
  return merge(p);
}

function toolbox(): THREE.BufferGeometry {
  return merge([
    [rbox(0.3, 0.13, 0.14, 0.012), at(0, -0.12, 0), '#c0392b'],
    [rbox(0.31, 0.02, 0.15, 0.006), at(0, -0.06, 0), '#1d1f24'],
    [new THREE.TorusGeometry(0.05, 0.008, 6, 12, Math.PI), at(0, -0.05, 0), '#1d1f24'],
  ]);
}

/** Where each prop sits: socket and offset (meters, in the socket frame). */
const PLACE: Record<Prop, { socket: Socket; m: THREE.Matrix4; build: () => THREE.BufferGeometry }> = {
  laptop_lap: { socket: 'hips', m: at(0, 0.125, 0.26), build: laptop },
  laptop_desk: { socket: 'root', m: at(0, 0.925, 0.37), build: laptop },
  controller: { socket: 'chest', m: at(0, 0.21, 0.3, -0.35, 0, 0), build: controller },
  wrench: { socket: 'hand_r', m: at(0, 0.0, 0.02, 0.6, 0, 0), build: wrench },
  creeper: { socket: 'root', m: at(0, 0, -0.18), build: creeper },
  toolbox: { socket: 'hand_r', m: at(0, 0, 0), build: toolbox },
};

const geometries = new Map<Prop, THREE.BufferGeometry>();

/** One avatar's set of props, attached to its body sockets (hidden until used). */
export class PropSet {
  readonly meshes = new Map<Prop, THREE.Mesh>();

  constructor(socket: (s: Socket) => THREE.Object3D) {
    for (const [name, place] of Object.entries(PLACE) as [Prop, (typeof PLACE)[Prop]][]) {
      let g = geometries.get(name);
      if (!g) geometries.set(name, (g = place.build()));
      const mesh = new THREE.Mesh(g, propMaterial());
      mesh.name = `prop_${name}`;
      mesh.matrixAutoUpdate = false;
      mesh.matrix.copy(place.m);
      mesh.visible = false;
      socket(place.socket).add(mesh);
      this.meshes.set(name, mesh);
    }
  }

  show(props: Prop[]): void {
    for (const [name, m] of this.meshes) m.visible = props.includes(name);
  }
}
