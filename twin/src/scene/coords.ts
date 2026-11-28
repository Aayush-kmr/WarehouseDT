import * as THREE from 'three';

// Layout coordinates: x right along the front wall, z from the front wall toward the back, y up.
// three.js is right-handed with the default camera looking down -z, so layout z maps to -z.
// Seen from the front, +x then appears on the right, matching the floor plan.

export const P = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, -z);

/** Yaw that turns a mesh's local +z toward a layout facing [fx, fz]. */
export const yawFor = (facing: [number, number]): number => Math.atan2(facing[0], -facing[1]);

export const toLayout = (v: THREE.Vector3): [number, number, number] => [
  round(v.x),
  round(v.y),
  round(-v.z),
];

const round = (n: number) => Math.round(n * 100) / 100;
