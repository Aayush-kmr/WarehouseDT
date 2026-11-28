import * as THREE from 'three';
import { CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import type { Layout, Rect } from '../types';
import { P } from './coords';

export interface Building {
  group: THREE.Group;
  /** Floor mesh, used for edit-mode placement raycasts. */
  floor: THREE.Mesh;
  /** 0 = closed, 1 = fully open. Animated by the caller. */
  setGarageOpen(fraction: number): void;
  /** Warm floor tint while heating (0..1). */
  setHeatGlow(amount: number): void;
}

const mat = (color: number, opts: Partial<THREE.MeshStandardMaterialParameters> = {}) =>
  new THREE.MeshStandardMaterial({ color, roughness: 0.85, metalness: 0.05, ...opts });

const WALL_T = 0.15;

function box(w: number, h: number, d: number, material: THREE.Material, x: number, y: number, z: number): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  m.position.copy(P(x, y, z));
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

function label(text: string, className = 'zone-label'): CSS2DObject {
  const el = document.createElement('div');
  el.className = className;
  el.textContent = text;
  return new CSS2DObject(el);
}

export function buildBuilding(layout: Layout): Building {
  const { width: W, length: L, height: H } = layout.building;
  const group = new THREE.Group();
  group.name = 'building';

  // Floor
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(W, L), mat(0x26262b, { roughness: 0.95 }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.copy(P(W / 2, 0, L / 2));
  floor.receiveShadow = true;
  floor.name = 'floor';
  group.add(floor);

  // Heat glow overlay (thermostat heating)
  const heatMat = new THREE.MeshBasicMaterial({ color: 0xff7a2f, transparent: true, opacity: 0, depthWrite: false });
  const heat = new THREE.Mesh(new THREE.PlaneGeometry(W, L), heatMat);
  heat.rotation.x = -Math.PI / 2;
  heat.position.copy(P(W / 2, 0.005, L / 2));
  group.add(heat);

  // Exterior walls: see-through so the orbit view shows the inside.
  const wallMat = mat(0x3a3a44, { transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide });
  const edgeMat = new THREE.LineBasicMaterial({ color: 0x6c6c7a });
  const addWall = (x0: number, z0: number, x1: number, z1: number, y0: number, y1: number) => {
    const w = Math.max(Math.abs(x1 - x0), WALL_T);
    const d = Math.max(Math.abs(z1 - z0), WALL_T);
    const h = y1 - y0;
    if (h <= 0 || (w <= WALL_T && d <= WALL_T)) return;
    const m = box(w, h, d, wallMat, (x0 + x1) / 2, y0 + h / 2, (z0 + z1) / 2);
    m.castShadow = false;
    group.add(m);
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(m.geometry), edgeMat);
    edges.position.copy(m.position);
    group.add(edges);
  };

  const front = layout.openings.filter((o) => o.wall === 'front').sort((a, b) => a.from - b.from);
  let cursor = 0;
  for (const o of front) {
    addWall(cursor, 0, o.from, 0, 0, H);
    addWall(o.from, 0, o.to, 0, o.height, H);
    cursor = o.to;
  }
  addWall(cursor, 0, W, 0, 0, H);
  addWall(0, L, W, L, 0, H);
  addWall(0, 0, 0, L, 0, H);
  addWall(W, 0, W, L, 0, H);

  // Garage door: a roll-up panel that shrinks toward its top roll.
  const door = layout.openings.find((o) => o.id === 'garage_door');
  const doorPanel = door
    ? box(door.to - door.from, door.height, 0.06, mat(0xb9b9c2, { metalness: 0.4, roughness: 0.5 }), (door.from + door.to) / 2, door.height / 2, 0)
    : undefined;
  if (door && doorPanel) {
    group.add(doorPanel);
    const roll = new THREE.Mesh(
      new THREE.CylinderGeometry(0.22, 0.22, door.to - door.from, 24),
      mat(0x8d8d96, { metalness: 0.5, roughness: 0.4 }),
    );
    roll.rotation.z = Math.PI / 2;
    roll.position.copy(P((door.from + door.to) / 2, door.height + 0.22, 0.25));
    group.add(roll);
  }

  // Zones
  for (const z of layout.zones) {
    const [x0, z0, x1, z1] = z.rect;
    const cx = (x0 + x1) / 2;
    const cz = (z0 + z1) / 2;
    if (z.style === 'rug') {
      const rug = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0 - 0.3, z1 - z0 - 0.3), mat(0x2f2540, { roughness: 1 }));
      rug.rotation.x = -Math.PI / 2;
      rug.position.copy(P(cx, 0.01, cz));
      rug.receiveShadow = true;
      group.add(rug);
    }
    if (z.style === 'room') {
      const h = z.wallHeight ?? 2.6;
      const roomMat = mat(0x4a4a55);
      const walls: Rect[] = [];
      if (x1 < W) walls.push([x1, z0, x1, z1]);
      if (x0 > 0) walls.push([x0, z0, x0, z1]);
      if (z0 > 0) walls.push([x0, z0, x1, z0]);
      if (z1 < L) walls.push([x0, z1, x1, z1]);
      for (const [a, b, c, d] of walls) {
        const w = Math.max(Math.abs(c - a), WALL_T);
        const dd = Math.max(Math.abs(d - b), WALL_T);
        group.add(box(w, h, dd, roomMat, (a + c) / 2, h / 2, (b + d) / 2));
      }
    }
    if (z.style !== 'none') {
      const l = label(z.name);
      l.position.copy(P(cx, z.style === 'room' ? (z.wallHeight ?? 2.6) + 0.4 : 0.2, cz));
      group.add(l);
    }
  }

  // Parking bays and placeholder cars
  const lineMat = new THREE.LineBasicMaterial({ color: 0x8a8a95 });
  const bodyMat = mat(0xd6d6dc, { metalness: 0.6, roughness: 0.35 });
  const glassMat = mat(0x15151a, { metalness: 0.3, roughness: 0.2 });
  for (const bay of layout.parking) {
    const [cx, cz] = bay.center;
    const [w, l] = bay.size;
    const pad = 0.35;
    const pts = [
      P(cx - w / 2 - pad, 0.02, cz - l / 2 - pad),
      P(cx + w / 2 + pad, 0.02, cz - l / 2 - pad),
      P(cx + w / 2 + pad, 0.02, cz + l / 2 + pad),
      P(cx - w / 2 - pad, 0.02, cz + l / 2 + pad),
    ];
    group.add(new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts), lineMat));
    const car = new THREE.Group();
    car.add(box(w, 0.75, l, bodyMat, cx, 0.55, cz));
    car.add(box(w * 0.86, 0.5, l * 0.48, glassMat, cx, 1.15, cz + l * 0.05));
    car.name = bay.id;
    group.add(car);
  }

  // Furniture
  for (const f of layout.furniture) {
    if (f.type === 'u_couch' && f.rect) {
      group.add(buildCouch(f.rect, f.open ?? '-x'));
    } else if (f.center && f.size) {
      const [cx, cz] = f.center;
      const [sx, sz] = f.size;
      const h = f.height ?? 0.5;
      const color = f.type === 'tv_stand' ? 0x1b1b20 : 0x2a2a30;
      group.add(box(sx, h, sz, mat(color), cx, h / 2, cz));
    } else if (f.type === 'speaker' && f.center) {
      const [cx, cz] = f.center;
      const h = f.height ?? 1.5;
      group.add(box(0.04, h - 0.4, 0.04, mat(0x444450), cx, (h - 0.4) / 2, cz));
      group.add(box(0.3, 0.4, 0.3, mat(0xdcdce2), cx, h - 0.2, cz));
    }
  }

  return {
    group,
    floor,
    setGarageOpen(fraction) {
      if (!door || !doorPanel) return;
      const f = THREE.MathUtils.clamp(fraction, 0, 1);
      const visible = Math.max(0.02, 1 - f);
      doorPanel.scale.y = visible;
      doorPanel.position.y = door.height - (door.height * visible) / 2;
    },
    setHeatGlow(amount) {
      heatMat.opacity = 0.12 * THREE.MathUtils.clamp(amount, 0, 1);
    },
  };
}

function buildCouch(rect: Rect, open: '-x' | '+x' | '-z' | '+z'): THREE.Group {
  const [x0, z0, x1, z1] = rect;
  const g = new THREE.Group();
  const m = mat(0x6b6b78, { roughness: 1 });
  const depth = 0.9;
  const seatH = 0.45;
  const backH = 0.85;
  const piece = (ax: number, az: number, bx: number, bz: number) => {
    const w = bx - ax;
    const d = bz - az;
    g.add(box(w, seatH, d, m, ax + w / 2, seatH / 2, az + d / 2));
  };
  const back = (ax: number, az: number, bx: number, bz: number) => {
    const w = bx - ax;
    const d = bz - az;
    g.add(box(w, backH, d, m, ax + w / 2, backH / 2, az + d / 2));
  };
  const bt = 0.25; // backrest thickness
  if (open === '-x') {
    piece(x1 - depth, z0, x1, z1); // base of the U, against +x
    piece(x0, z0, x1 - depth, z0 + depth); // arm along z0
    piece(x0, z1 - depth, x1 - depth, z1); // arm along z1
    back(x1 - bt, z0, x1, z1);
    back(x0, z0, x1 - bt, z0 + bt);
    back(x0, z1 - bt, x1 - bt, z1);
  } else if (open === '+x') {
    piece(x0, z0, x0 + depth, z1);
    piece(x0 + depth, z0, x1, z0 + depth);
    piece(x0 + depth, z1 - depth, x1, z1);
    back(x0, z0, x0 + bt, z1);
    back(x0 + bt, z0, x1, z0 + bt);
    back(x0 + bt, z1 - bt, x1, z1);
  } else if (open === '-z') {
    piece(x0, z1 - depth, x1, z1);
    piece(x0, z0, x0 + depth, z1 - depth);
    piece(x1 - depth, z0, x1, z1 - depth);
    back(x0, z1 - bt, x1, z1);
    back(x0, z0, x0 + bt, z1 - bt);
    back(x1 - bt, z0, x1, z1 - bt);
  } else {
    piece(x0, z0, x1, z0 + depth);
    piece(x0, z0 + depth, x0 + depth, z1);
    piece(x1 - depth, z0 + depth, x1, z1);
    back(x0, z0, x1, z0 + bt);
    back(x0, z0 + bt, x0 + bt, z1);
    back(x1 - bt, z0 + bt, x1, z1);
  }
  g.name = 'u_couch';
  return g;
}
