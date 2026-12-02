import * as THREE from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { Layout } from '../types';
import { clock, Fade } from '../clock';
import { GarageDoor } from './garage';
import { SHADOW_LAYER } from './reflection';

/** A group of meshes that fades out when it sits between the camera and the room. */
interface Fadeable {
  name: string;
  meshes: THREE.Mesh[];
  materials: THREE.MeshStandardMaterial[];
  between(cam: THREE.Vector3): boolean;
  floor: number;
  fade: Fade;
}

export interface Warehouse {
  root: THREE.Object3D;
  floor: THREE.Mesh;
  fixtures: Map<string, THREE.Object3D>;
  /** Original device positions baked into the model (world space). */
  anchors: Map<string, THREE.Vector3>;
  placeholders: Map<string, THREE.Object3D>;
  garage?: GarageDoor;
  /** Static meshes (shell and furniture) for reflections and shadows. */
  statics: THREE.Mesh[];
  /** Always-on warm decor lights (string lights, lamp shade, couch cove), for bloom. */
  glows: THREE.Mesh[];
  updateFades(camera: THREE.Camera, instant?: boolean): void;
  /** Current roof opacity (1 solid, 0 faded away because the camera is above it). */
  roofOpacity(): number;
}

const WALL_FLOOR = 0.15; // walls fade to 15% opacity
const FADE_S = 0.3;

export function setupWarehouse(gltf: GLTF, layout: Layout): Warehouse {
  const root = gltf.scene;
  root.name = 'warehouse';
  root.updateMatrixWorld(true);
  const { width: W, length: L, height: H } = layout.building;

  const byName = (n: string) => root.getObjectByName(n);
  const meshesOf = (o: THREE.Object3D | undefined): THREE.Mesh[] => {
    const out: THREE.Mesh[] = [];
    o?.traverse((c) => {
      if ((c as THREE.Mesh).isMesh) out.push(c as THREE.Mesh);
    });
    return out;
  };

  // Materials: glTF gives MeshStandard/Physical. The baked atlas sits in aoMap (TEXCOORD_1) and
  // darkens every ambient and environment contribution; device lights stay real-time on top.
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    m.receiveShadow = true;
    m.castShadow = false;
    for (const mat of Array.isArray(m.material) ? m.material : [m.material]) {
      const sm = mat as THREE.MeshStandardMaterial;
      if (sm.aoMap) sm.aoMapIntensity = 1;
      sm.envMapIntensity = 1;
    }
  });

  const floor = byName('floor') as THREE.Mesh;
  const statics: THREE.Mesh[] = [];
  for (const n of ['floor', 'wall_front', 'wall_back', 'wall_left', 'wall_right', 'static_man_cave', 'bathroom']) {
    statics.push(...meshesOf(byName(n)));
  }
  // Shadow casters stay few: the couch (cars add their bodies), so the two shadow passes stay cheap.
  for (const m of meshesOf(byName('static_man_cave'))) {
    m.castShadow = /^(velvet|cushion|throw|plant)/.test((m.material as THREE.Material).name);
    if (m.castShadow) m.layers.enable(SHADOW_LAYER);
  }

  // Fixtures, anchors, placeholder cars.
  const fixtures = new Map<string, THREE.Object3D>();
  const anchors = new Map<string, THREE.Vector3>();
  root.traverse((o) => {
    if (o.name.startsWith('fixture_')) fixtures.set(o.name.slice('fixture_'.length), o);
    if (o.name.startsWith('anchor_')) anchors.set(o.name.slice('anchor_'.length), o.getWorldPosition(new THREE.Vector3()));
  });
  const placeholders = new Map<string, THREE.Object3D>();
  const ph = byName('placeholders');
  if (ph) {
    for (const c of [...ph.children]) placeholders.set(c.name.replace('placeholder_', ''), c);
    ph.removeFromParent();
  }

  // Fading shell parts. Each wall gets its own material copy.
  const fadeables: Fadeable[] = [];
  const addFade = (name: string, objs: (THREE.Object3D | undefined)[], between: Fadeable['between'], floorOpacity: number) => {
    const meshes = objs.flatMap(meshesOf);
    if (!meshes.length) return;
    const materials: THREE.MeshStandardMaterial[] = [];
    for (const m of meshes) {
      const mat = (m.material as THREE.MeshStandardMaterial).clone();
      mat.userData.fades = true; // both variants compile at load (Renderer.compile)
      // Faded, a double-sided transparent mesh is drawn once, not as a back then a front pass (three's default):
      // one draw call, and no shader parameters rebuilt twice a frame.
      mat.forceSinglePass = true;
      m.material = mat;
      materials.push(mat);
    }
    fadeables.push({ name, meshes, materials, between, floor: floorOpacity, fade: new Fade(1) });
  };
  const eps = 0.05;
  addFade('wall_front', [byName('wall_front')], (c) => c.z > eps, WALL_FLOOR);
  addFade('wall_back', [byName('wall_back')], (c) => c.z < -L - eps, WALL_FLOOR);
  addFade('wall_left', [byName('wall_left')], (c) => c.x < -eps, WALL_FLOOR);
  addFade('wall_right', [byName('wall_right')], (c) => c.x > W + eps, WALL_FLOOR);
  addFade('roof', [byName('roof')], (c) => c.y > H + eps, 0);

  const door = layout.openings.find((o) => o.id === 'garage_door');
  const garage = door ? new GarageDoor(root, door, layout.building) : undefined;

  const glows: THREE.Mesh[] = [];
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh && (m.material as THREE.Material).name === 'warm_glow') glows.push(m);
  });
  for (const m of meshesOf(byName('static_decor'))) {
    if (/^(soft_fabric|plant)/.test((m.material as THREE.Material).name)) {
      m.castShadow = true;
      m.layers.enable(SHADOW_LAYER);
    }
  }

  return {
    root,
    floor,
    glows,
    fixtures,
    anchors,
    placeholders,
    garage,
    statics,
    roofOpacity() {
      return fadeables.find((f) => f.name === 'roof')?.fade.value(clock.now) ?? 1;
    },
    updateFades(camera, instant = false) {
      const cam = camera.position;
      for (const f of fadeables) {
        const target = f.between(cam) ? f.floor : 1;
        if (instant) f.fade.snap(target);
        else f.fade.set(target, FADE_S);
        const o = f.fade.value(clock.now);
        const visible = o > 0.01;
        for (const m of f.meshes) m.visible = visible;
        for (const mat of f.materials) {
          const transparent = o < 0.999;
          if (mat.transparent !== transparent) {
            mat.transparent = transparent;
            mat.depthWrite = !transparent;
            mat.needsUpdate = true;
          }
          mat.opacity = o;
        }
        // The closed door would hide the front bays: it fades with the front wall, but stays readable.
        if (f.name === 'wall_front') garage?.setOpacity(1 - ((1 - o) / (1 - WALL_FLOOR)) * 0.6);
      }
    },
  };
}
