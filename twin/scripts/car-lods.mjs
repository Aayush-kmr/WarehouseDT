// npm run car-lods: the phone tier's lighter cars. Reads twin/cars/<model>.glb, simplifies every primitive with
// meshoptimizer to about 60k triangles per car (paint and glass keep more, interior and trim give up more) and
// writes twin/cars/lod/<model>.glb with the same nodes, materials, extras and KTX2 textures.
import { readdirSync, mkdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dequantize, meshopt, prune, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import { ROOT } from './lib.mjs';

const BUDGET = 60_000;
/** Share of the base ratio each material keeps (curved, visible panels keep more). */
const WEIGHT = { paint: 1.35, glass: 1.4, headlight: 0.8, taillight: 0.9, rim: 0.9, tire: 0.8, caliper: 0.6, chrome: 1, trim: 0.75, interior: 0.35, badge: 0.5 };
/** Body panels keep their open borders (panel gaps, glass edges): collapsing them opens cracks you can see through. */
const LOCKED = new Set(['paint', 'glass', 'chrome', 'headlight', 'taillight']);
const CARS = join(ROOT, 'cars');
const OUT = join(CARS, 'lod');

await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready, MeshoptSimplifier.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });

const triangles = (doc) =>
  doc
    .getRoot()
    .listMeshes()
    .flatMap((m) => m.listPrimitives())
    .reduce((a, p) => a + (p.getIndices()?.getCount() ?? p.getAttribute('POSITION').getCount()) / 3, 0);

/** Simplify one primitive in place: normals weigh in (curved panels keep their shading), `error` is relative to
 * the mesh size. */
function simplify(prim, ratio, error, lockBorder) {
  const pos = prim.getAttribute('POSITION');
  const nrm = prim.getAttribute('NORMAL');
  const idx = prim.getIndices();
  if (!pos || !idx) return;
  const indices = Uint32Array.from(idx.getArray());
  const target = Math.floor((indices.length / 3) * ratio) * 3;
  const positions = Float32Array.from(pos.getArray());
  const flags = lockBorder ? ['LockBorder'] : [];
  const [out] = nrm
    ? MeshoptSimplifier.simplifyWithAttributes(indices, positions, 3, Float32Array.from(nrm.getArray()), 3, [0.6, 0.6, 0.6], null, target, error, flags)
    : MeshoptSimplifier.simplify(indices, positions, 3, target, error, flags);
  idx.setArray(pos.getCount() > 65535 ? out : Uint16Array.from(out));
}

/** Simplify a fresh copy of the car at base ratio `r`. */
async function lod(file, r) {
  const doc = await io.read(file);
  await doc.transform(dequantize(), weld());
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const role = (prim.getMaterial()?.getName() ?? '').split(/[^a-z]/)[0];
      const ratio = Math.min(1, r * (WEIGHT[role] ?? 1));
      if (ratio >= 0.999) continue;
      // Body panels: within about 1.5 mm per meter, so layered parts (trim on paint, glass in its frame) never
      // poke through each other.
      simplify(prim, ratio, LOCKED.has(role) ? 0.0015 : 0.004, LOCKED.has(role));
    }
  }
  return doc;
}

mkdirSync(OUT, { recursive: true });
for (const name of readdirSync(CARS).filter((f) => f.endsWith('.glb'))) {
  const file = join(CARS, name);
  const before = triangles(await io.read(file));
  // Binary search the base ratio that lands just under the budget.
  let lo = 0.02;
  let hi = 1;
  let best;
  for (let i = 0; i < 7; i++) {
    const r = (lo + hi) / 2;
    const doc = await lod(file, r);
    const n = triangles(doc);
    if (n <= BUDGET) {
      best = { doc, n, r };
      lo = r;
    } else hi = r;
  }
  if (!best) {
    // The error bounds stop the simplifier first: keep the lightest version they allow.
    const doc = await lod(file, lo);
    best = { doc, n: triangles(doc), r: lo };
  }
  await best.doc.transform(prune({ keepLeaves: true, keepExtras: true }), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
  const out = join(OUT, name);
  await io.write(out, best.doc);
  console.log(`${name}: ${before} -> ${best.n} triangles (base ratio ${best.r.toFixed(3)}), ${(statSync(out).size / 1e6).toFixed(2)} MB`);
}
