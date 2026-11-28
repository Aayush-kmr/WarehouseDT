// Source car model -> twin/cars/<model>.glb, ready for the twin scene.
//
//   node scripts/prep-car.mjs <model> [--no-ktx] [--keep-work] [--budget=N]
//
// Output contract (what twin-scene can rely on):
//   - meters, Y up, nose along +Z, footprint centered on x = z = 0, tires touching y = 0
//   - car's right side is -X, left side is +X (nose +Z, up +Y)
//   - lamp_head_l/r, lamp_tail_l/r: empty nodes at the lamps (outer face, per side) for real lights.
//   - nodes: <model> > body, wheel_fl, wheel_fr, wheel_rl, wheel_rr. Each wheel node sits at the
//     wheel center with identity rotation, so spinning it about local X turns the wheel.
//     Geometry hangs under <wheel>_geo (it carries the mesh quantization transform).
//   - materials named exactly by role (ROLE_NAMES). headlight and taillight have emissiveFactor 0;
//     their lit color is in material extras.emissive (three.js: material.userData.emissive).
//   - EXT_meshopt_compression + KHR_mesh_quantization geometry, KHR_texture_basisu textures.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync, rmSync } from 'node:fs';
import { dirname, extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Primitive } from '@gltf-transform/core';
import { KHRMaterialsClearcoat } from '@gltf-transform/extensions';
import {
  compactPrimitive, convertPrimitiveToTriangles, dequantize, joinPrimitives, meshopt, normals, prune,
  transformPrimitive, weld,
} from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';
import { CARS, ROLE_NAMES } from './cars.config.mjs';
import { createIO, triCount } from './lib.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const id = args.find((a) => !a.startsWith('--'));
const NO_KTX = args.includes('--no-ktx');
const KEEP_WORK = args.includes('--keep-work');
const recipe = CARS[id];
if (!recipe) die(`unknown model "${id}". Known: ${Object.keys(CARS).join(', ')}`);
const SRC_DIR = join(ROOT, 'source', id);

const budgetArg = args.find((a) => a.startsWith('--budget='));
const BUDGET = budgetArg ? Number(budgetArg.split('=')[1]) : recipe.budget ?? 150_000;
const MAX_BYTES = 8 * 1024 * 1024;
const WHEELS = ['wheel_fl', 'wheel_fr', 'wheel_rl', 'wheel_rr'];
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const SRGB = Float32Array.from({ length: 256 }, (_, i) => (i / 255 <= 0.04045 ? i / 255 / 12.92 : ((i / 255 + 0.055) / 1.055) ** 2.4));
const textureCache = new Map();
const WORK = join(ROOT, '.work');
mkdirSync(WORK, { recursive: true });
const log = (...m) => console.log(`[${id}]`, ...m);

// --- 1. Load (non-glTF sources go through Blender) ----------------------------------------------
// Source: recipe.source if set, else the one model file found in source/<id>/ (a Sketchfab zip is unpacked).
let inPath = recipe.source ? join(SRC_DIR, recipe.source) : findSource(SRC_DIR);
if (!existsSync(inPath)) die(`missing ${inPath}`);
recipe.source = relative(SRC_DIR, inPath);
if (!['.glb', '.gltf'].includes(extname(inPath).toLowerCase())) {
  const out = join(WORK, `${id}.blender.glb`);
  log('converting with Blender:', recipe.source);
  execFileSync('blender', ['-b', '--factory-startup', '--python', join(ROOT, 'scripts/blender/to-glb.py'), '--',
    inPath, out, recipe.blenderFix ? join(ROOT, 'scripts/blender', recipe.blenderFix) : ''], { stdio: 'inherit' });
  inPath = out;
}
const io = await createIO();
const doc = await io.read(inPath);
const root = doc.getRoot();
await doc.transform(dequantize(), normals({ overwrite: false }));
const scene = root.getDefaultScene() ?? root.listScenes()[0];
const sourceTris = countSceneTris(scene);
log(`source: ${recipe.source}, ${sourceTris} triangles, ${root.listMaterials().length} materials`);

// --- 2. Collect primitive instances, drop junk, assign roles --------------------------------------
const removed = new Set();
const unmatched = new Map();
let instances = [];
const DEFAULT_JUNK = /(^|[_\s.-])(LOD[1-9]|shadow(plane)?|ground(plane)?|backdrop|turntable|studio)([_\s.-]|$)/i;
(function walk(node, path) {
  const name = node.getName() ?? '';
  if (DEFAULT_JUNK.test(name) || (recipe.remove ?? []).some((r) => r.test(name))) {
    removed.add(name || '(unnamed)');
    return;
  }
  const here = [...path, name];
  const mesh = node.getMesh();
  if (mesh) {
    if (node.getExtension('EXT_mesh_gpu_instancing')) log('warn: GPU-instanced node ignored:', name);
    for (const prim of mesh.listPrimitives()) {
      const matName = prim.getMaterial()?.getName() ?? '';
      if ((recipe.removeMaterials ?? []).some((r) => r.test(matName))) { removed.add(`material ${matName}`); continue; }
      const role = assignRole(here, matName);
      if (!role) { const k = `${matName || '(no name)'} @ ${here.filter(Boolean).join('/')}`; unmatched.set(k, triCount(prim)); continue; }
      if (role === 'drop') { removed.add(`${name}:${matName}`); continue; }
      instances.push({ prim, path: here, role, world: node.getWorldMatrix(), srcMat: prim.getMaterial() });
    }
  }
  for (const c of node.listChildren()) walk(c, here);
})({ getName: () => '', getMesh: () => null, listChildren: () => scene.listChildren() }, []);

if (unmatched.size) {
  console.error(`[${id}] these primitives match no role; add them to roles/nodeRoles or set fallbackRole:`);
  for (const [k, t] of unmatched) console.error(`   ${t} tris  ${k}`);
  process.exit(1);
}
if (removed.size) log('removed:', [...removed].join(', '));

function assignRole(path, matName) {
  const names = [...path].reverse().filter(Boolean);
  // nodeRoles: [regex, role, materialRegex?]; regex is tried on each node name and on the full path.
  const full = path.filter(Boolean).join('/');
  for (const [re, role, matRe] of recipe.nodeRoles ?? []) {
    if (matRe && !matRe.test(matName)) continue;
    if (re.test(full) || names.some((n) => re.test(n))) return role;
  }
  for (const [re, role] of recipe.roles ?? []) if (re.test(matName)) return role;
  for (const [re, role] of recipe.roles ?? []) if (names.some((n) => re.test(n))) return role;
  return recipe.fallbackRole;
}

// --- 3. Orientation, ground planes, footprint ------------------------------------------------------
const R = axesMatrix(recipe.axes ?? { up: '+y', nose: '+z' });
for (const inst of instances) inst.bounds = primBounds(inst.prim, mul(R, inst.world));

const all = unionBounds(instances.map((i) => i.bounds));
const extent = [0, 1, 2].map((k) => all.max[k] - all.min[k]);
instances = instances.filter((inst) => {
  const b = inst.bounds;
  const dx = b.max[0] - b.min[0], dy = b.max[1] - b.min[1], dz = b.max[2] - b.min[2];
  const flat = dy < 0.01 * Math.max(dx, dz) && dx > 0.6 * extent[0] && dz > 0.6 * extent[2];
  if (flat) removed.add(`ground plane ${inst.path.filter(Boolean).at(-1)}`);
  return !flat;
});
const carB = unionBounds(instances.map((i) => i.bounds));
const center = [(carB.min[0] + carB.max[0]) / 2, (carB.min[2] + carB.max[2]) / 2];
const lengthRaw = carB.max[2] - carB.min[2];
if (carB.max[0] - carB.min[0] > lengthRaw) log('warn: model is wider than it is long; check recipe.axes.nose');

// Scale to the official length.
const s = recipe.spec.length / lengthRaw;
const toCar = mul(translation([-s * center[0], 0, -s * center[1]]), mul(scaling(s), R));
log(`scale ${s.toFixed(5)} (raw length ${lengthRaw.toFixed(4)} -> ${recipe.spec.length} m)`);

// Wheel parts are matched by node or material name; calipers and interior never spin.
const isWheelPart = (inst) => !!recipe.wheels && !['caliper', 'interior'].includes(inst.role)
  && (inst.path.some((n) => n && recipe.wheels.test(n)) || recipe.wheels.test(inst.srcMat?.getName() ?? ''));
if (!recipe.wheels) log('warn: no wheels regex in recipe; wheels stay part of the body');
if (instances.some((i) => i.role === 'wheel' && !isWheelPart(i))) die('role "wheel" used outside the wheels regex');

// --- 4. Role materials ------------------------------------------------------------------------------
// Pseudo-roles: 'light' is split front/back into headlight/taillight, 'wheel' into tire/rim by radius.
const PSEUDO = { headlight: 'light', taillight: 'light', tire: 'wheel', rim: 'wheel' };
const clearcoatExt = doc.createExtension(KHRMaterialsClearcoat);
const roleMats = {};
for (const role of ROLE_NAMES) {
  const members = instances.filter((i) => i.role === role || i.role === PSEUDO[role]);
  if (!members.length) continue;
  roleMats[role] = await makeRoleMaterial(role, members);
}

// --- 5. Bake transforms, split wheels and lights, join per role ---------------------------------------
// Every primitive is baked into car space, then wheel parts are split per triangle by quadrant
// (sources often put two or four wheels in one mesh) and lights per triangle by front/back.
let pieces = [];
for (const inst of instances) {
  const p = bakePrimitive(inst.prim);
  if (!p) continue;
  transformPrimitive(p, mul(toCar, inst.world));
  const base = { srcMat: inst.srcMat, name: inst.path.filter(Boolean).at(-1) };
  if (isWheelPart(inst)) {
    // +X is the car's left, +Z the front.
    splitPrimitive(p, (c) => (c[2] > 0 ? 0 : 2) + (c[0] > 0 ? 0 : 1))
      .forEach((q, k) => q && pieces.push({ ...base, prim: q, target: WHEELS[k], role: inst.role }));
  } else if (inst.role === 'light') {
    splitPrimitive(p, (c) => (c[2] > 0 ? 0 : 1))
      .forEach((q, k) => q && pieces.push({ ...base, prim: q, target: 'body', role: k ? 'taillight' : 'headlight' }));
  } else {
    pieces.push({ ...base, prim: p, target: 'body', role: inst.role });
  }
}
const wheelCenter = {};
const wheelPieces = pieces.filter((pc) => pc.target !== 'body');
for (const w of WHEELS) {
  const mine = wheelPieces.filter((pc) => pc.target === w);
  if (!mine.length) { if (recipe.wheels) die(`wheels regex found nothing for ${w}`); continue; }
  const b = unionBounds(mine.map((pc) => primBounds(pc.prim, IDENTITY)));
  wheelCenter[w] = [0, 1, 2].map((k) => (b.min[k] + b.max[k]) / 2);
}
const groundY = unionBounds((wheelPieces.length ? wheelPieces : pieces).map((pc) => primBounds(pc.prim, IDENTITY))).min[1];
for (const pc of pieces) {
  const off = pc.target === 'body' ? [0, -groundY, 0] : wheelCenter[pc.target].map((v) => -v);
  transformPrimitive(pc.prim, translation(off));
}
for (const w of Object.keys(wheelCenter)) wheelCenter[w][1] -= groundY;
// Lamp covers inside a shared glass mesh: windows sit above the beltline, lamp covers below it.
// Tinted glass over a lamp hides it, so glass below recipe.lampCovers x height is dropped.
if (recipe.lampCovers) {
  const top = unionBounds(pieces.map((pc) => primBounds(pc.prim, IDENTITY))).max[1];
  const cut = recipe.lampCovers * top;
  let dropped = 0;
  pieces = pieces.flatMap((pc) => {
    if (pc.role !== 'glass' || pc.target !== 'body') return [pc];
    const [keep, low] = splitPrimitive(pc.prim, (c) => (c[1] < cut ? 1 : 0));
    if (low) { dropped += triCount(low); low.dispose(); }
    return keep ? [{ ...pc, prim: keep }] : [];
  });
  log(`lamp covers: dropped ${dropped} glass triangles below ${cut.toFixed(2)} m`);
}
// Tire vs rim for 'wheel' parts: by distance from the axle (local X axis).
const tireRatio = recipe.tireRatio ?? 0.8;
pieces = pieces.flatMap((pc) => {
  if (pc.role !== 'wheel') return [pc];
  const radius = wheelCenter[pc.target][1];
  return splitPrimitive(pc.prim, (c) => (Math.hypot(c[1], c[2]) > tireRatio * radius ? 0 : 1))
    .map((q, k) => q && { ...pc, prim: q, role: k ? 'rim' : 'tire' }).filter(Boolean);
});
// Measured size (car space). Width is taken below the beltline (60% of the height) so mirrors,
// which often sit inside shared meshes, never count; the specs are quoted without mirrors.
const pieceBounds = (pc) => {
  const b = primBounds(pc.prim, IDENTITY);
  const o = pc.target === 'body' ? [0, 0, 0] : wheelCenter[pc.target];
  return { min: b.min.map((v, k) => v + o[k]), max: b.max.map((v, k) => v + o[k]) };
};
function measure() {
  const all = unionBounds(pieces.map(pieceBounds));
  const cut = 0.6 * all.max[1];
  let lo = Infinity, hi = -Infinity;
  for (const pc of pieces) {
    const o = pc.target === 'body' ? [0, 0, 0] : wheelCenter[pc.target];
    const pos = pc.prim.getAttribute('POSITION').getArray();
    for (let i = 0; i < pos.length; i += 3) if (pos[i + 1] + o[1] < cut) { lo = Math.min(lo, pos[i] + o[0]); hi = Math.max(hi, pos[i] + o[0]); }
  }
  return { all, length: all.max[2] - all.min[2], width: all.max[0] - all.min[0], widthNoMirrors: hi - lo, height: all.max[1] };
}
let m0 = measure();
// Optional: a source whose proportions are off can be fitted to the spec width and height.
// The body scales non-uniformly; wheels scale evenly in Y and Z so they stay round.
const fit = { x: 1, y: 1 };
if (recipe.fit) {
  if (recipe.fit.width) fit.x = recipe.spec.width / m0.widthNoMirrors;
  if (recipe.fit.height) fit.y = recipe.spec.height / m0.height;
  log(`fit to spec: width x${fit.x.toFixed(4)}, height x${fit.y.toFixed(4)}`);
  for (const pc of pieces) {
    const sc = pc.target === 'body' ? [fit.x, fit.y, 1] : [fit.x, fit.y, fit.y];
    transformPrimitive(pc.prim, [sc[0], 0, 0, 0, 0, sc[1], 0, 0, 0, 0, sc[2], 0, 0, 0, 0, 1]);
  }
  for (const w of Object.keys(wheelCenter)) wheelCenter[w] = [wheelCenter[w][0] * fit.x, wheelCenter[w][1] * fit.y, wheelCenter[w][2]];
}
const m1 = measure();
const final = m1.all;
if (process.env.DEBUG_EXTENTS) {
  for (const [label, k, sign] of [['widest +x', 0, 1], ['highest', 1, 1], ['lowest', 1, -1], ['front', 2, 1], ['rear', 2, -1]]) {
    const top = pieces.map((pc) => ({ pc, v: sign > 0 ? pieceBounds(pc).max[k] : -pieceBounds(pc).min[k] })).sort((a, b) => b.v - a.v).slice(0, 4);
    log(label, top.map(({ pc, v }) => `${(sign * v).toFixed(3)} ${pc.role}/${pc.srcMat?.getName()}@${pc.name}`).join(' | '));
  }
}

// Every source node goes; prune() alone keeps detached subtrees (and their meshes) alive.
const oldNodes = root.listNodes();
const car = doc.createNode(id);
const bodyNode = doc.createNode('body').setMesh(doc.createMesh('body'));
car.addChild(bodyNode);
const targets = { body: bodyNode };
for (const w of WHEELS) {
  if (!wheelCenter[w]) continue;
  const geo = doc.createNode(`${w}_geo`).setMesh(doc.createMesh(w));
  targets[w] = geo;
  car.addChild(doc.createNode(w).setTranslation(wheelCenter[w]).addChild(geo));
}
// Lamp anchors: empty nodes where the scene can hang real lights (a lamp only reads as lit when it
// throws light). One per side: area-weighted center of that side's lamp surface, at its outer face.
const lamps = lampAnchors(pieces);
for (const [name, pos] of Object.entries(lamps)) {
  const [kind, side] = name.split('_').slice(1);
  car.addChild(doc.createNode(name).setTranslation(pos).setExtras({ lamp: kind, side }));
}
if (Object.keys(lamps).length < 4) log('warn: lamp anchors found only for', Object.keys(lamps).join(', '));
const groups = new Map();
for (const pc of pieces) {
  const rm = roleMats[pc.role];
  await finishAttributes(pc, rm);
  pc.prim.setMaterial(rm.mat);
  const key = `${pc.target}|${pc.role}`;
  if (!groups.has(key)) groups.set(key, []);
  groups.get(key).push(pc.prim);
}
for (const [key, prims] of groups) {
  const [target] = key.split('|');
  const joined = prims.length > 1 ? joinPrimitives(prims) : prims[0];
  if (prims.length > 1) prims.forEach((p) => p.dispose());
  targets[target].getMesh().addPrimitive(joined);
}
for (const n of scene.listChildren()) scene.removeChild(n);
for (const n of oldNodes) n.dispose();
scene.addChild(car);
for (const sc of root.listScenes()) if (sc !== scene) sc.dispose();
root.setDefaultScene(scene);
for (const a of root.listAnimations()) a.dispose();
for (const c of root.listCameras()) c.dispose();
for (const e of root.listExtensionsUsed()) {
  if (['KHR_materials_variants', 'KHR_lights_punctual', 'KHR_materials_iridescence', 'KHR_materials_sheen',
    'KHR_materials_transmission', 'KHR_materials_volume', 'KHR_materials_emissive_strength'].includes(e.extensionName)) e.dispose();
}
await doc.transform(prune({ keepExtras: true }), weld());

// --- 6. Simplify to budget ----------------------------------------------------------------------------
await MeshoptSimplifier.ready;
simplifyToBudget();
const outTris = countSceneTris(scene);
{
  const per = {};
  for (const m of root.listMeshes()) for (const p of m.listPrimitives()) per[p.getMaterial().getName()] = (per[p.getMaterial().getName()] ?? 0) + triCount(p);
  log('triangles by role:', Object.entries(per).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', '));
}
log(`triangles: ${sourceTris} -> ${outTris} (budget ${BUDGET})`);

// --- 7. Textures (max 2048, KTX2) and geometry compression ---------------------------------------------
const outPath = join(ROOT, `${id}.glb`);
const pre = join(WORK, `${id}.pre.glb`);
await resizeTextures(2048);
await io.write(pre, doc);
let texturedPath = pre;
if (!NO_KTX && root.listTextures().length) {
  const env = { ...process.env, PATH: `${join(ROOT, '.tools/ktx/bin')}:${process.env.PATH}` };
  const cli = join(ROOT, 'node_modules/.bin/gltf-transform');
  const mid = join(WORK, `${id}.uastc.glb`);
  const fin = join(WORK, `${id}.ktx.glb`);
  // UASTC for data textures (normal, ORM), ETC1S for color textures.
  execFileSync(cli, ['uastc', pre, mid, '--slots', '{normalTexture,metallicRoughnessTexture,occlusionTexture}',
    '--level', '2', '--rdo', '--rdo-lambda', '0.5', '--zstd', '18'], { env, stdio: 'pipe' });
  execFileSync(cli, ['etc1s', mid, fin, '--slots', '{baseColorTexture,emissiveTexture}', '--quality', '160'],
    { env, stdio: 'pipe' });
  texturedPath = fin;
}
const outDoc = await io.read(texturedPath);
await outDoc.transform(
  meshopt({ encoder: MeshoptEncoder, level: 'medium', quantizePosition: 14, quantizeNormal: 10, quantizeTexcoord: 12 }),
);
outDoc.getRoot().getAsset().generator = 'HomeDT twin/cars prep-car.mjs';
await io.write(outPath, outDoc);
if (!KEEP_WORK) rmSync(WORK, { recursive: true, force: true });

// --- 8. Measure and record ---------------------------------------------------------------------------
const bytes = statSync(outPath).size;
const measured = { length: round(m1.length), width: round(m1.width), widthNoMirrors: round(m1.widthNoMirrors), height: round(m1.height) };
const pct = (a, b) => (b ? round(((a - b) / b) * 100, 2) : null);
const entry = {
  source: recipe.source, sourceTriangles: sourceTris, spec: recipe.spec,
  prep: {
    triangles: outTris, bytes, scale: round(s, 5),
    materials: outDoc.getRoot().listMaterials().map((m) => m.getName()),
    wheels: WHEELS.filter((w) => wheelCenter[w]),
    lamps,
    ...(recipe.fit ? { fit: { width: round(fit.x, 4), height: round(fit.y, 4), before: { width: round(m0.widthNoMirrors), height: round(m0.height) } } } : {}),
    measured,
    deltaPct: { length: pct(measured.length, recipe.spec.length), width: pct(measured.widthNoMirrors, recipe.spec.width), height: pct(measured.height, recipe.spec.height) },
  },
};
const statsPath = join(ROOT, 'shots/stats.json');
mkdirSync(dirname(statsPath), { recursive: true });
const stats = existsSync(statsPath) ? JSON.parse(readFileSync(statsPath, 'utf8')) : {};
stats[id] = { ...(stats[id] ?? {}), ...entry };
writeFileSync(statsPath, JSON.stringify(sortKeys(stats), null, 2) + '\n');
log(`wrote ${outPath.replace(ROOT + '/', 'twin/cars/')}: ${(bytes / 1048576).toFixed(2)} MB, materials ${entry.prep.materials.join(' ')}`);
log('measured', measured, 'delta % vs spec', entry.prep.deltaPct);
const problems = [];
if (outTris > BUDGET) problems.push(`triangles ${outTris} > ${BUDGET}`);
if (bytes > MAX_BYTES) problems.push(`size ${(bytes / 1048576).toFixed(2)} MB > 8 MB`);
for (const r of ['headlight', 'taillight', 'paint', 'glass', 'tire', 'rim']) if (!roleMats[r]) problems.push(`no ${r} material`);
for (const [k, v] of Object.entries(entry.prep.deltaPct)) if (v !== null && Math.abs(v) > 3) problems.push(`${k} off spec by ${v}%`);
if (problems.length) { console.warn(`[${id}] CHECK:`, problems.join('; ')); process.exitCode = 2; }

// =====================================================================================================

async function makeRoleMaterial(role, members) {
  const byMat = new Map();
  for (const m of members) byMat.set(m.srcMat, (byMat.get(m.srcMat) ?? 0) + triCount(m.prim));
  const srcMats = [...byMat.keys()];
  const dominant = [...byMat.entries()].sort((a, b) => b[1] - a[1])[0][0];
  const mat = doc.createMaterial(role);
  const texKey = (m) => (m ? [m.getBaseColorTexture(), m.getNormalTexture(), m.getMetallicRoughnessTexture(), m.getOcclusionTexture()].map((t) => (t ? root.listTextures().indexOf(t) : -1)).join(',') : '');
  // "Same textures" only counts when there are textures: untextured parts with different colors
  // must go the vertex-color route, or they all take the dominant part's color.
  const sameTextures = new Set(srcMats.map(texKey)).size === 1 && (srcMats.length === 1 || /\d/.test(texKey(dominant).replace(/-1/g, '')));
  const textured = ['tire', 'rim', 'trim', 'interior', 'headlight', 'taillight', 'chrome'].includes(role)
    || (role === 'badge' && recipe.badges === 'keep');
  let keepUV = false;
  let vertexColor = false;
  const weighted = (fn) => { let t = 0, w = 0; for (const [m, n] of byMat) { t += fn(m) * n; w += n; } return t / w; };

  if (textured && sameTextures && dominant) {
    // One source look (or several sharing the same textures): keep its textures.
    copyPBR(mat, dominant);
    keepUV = [mat.getBaseColorTexture(), mat.getNormalTexture(), mat.getMetallicRoughnessTexture(), mat.getOcclusionTexture(), mat.getEmissiveTexture()].some(Boolean);
  } else if (srcMats.length > 1 || dominant?.getBaseColorTexture()) {
    // Mixed members or texture atlases: bake each part's color (sampled from its own texture) into
    // vertex colors so merging keeps the look; metal/rough are averaged by triangle count.
    vertexColor = true;
    mat.setBaseColorFactor([1, 1, 1, 1]);
    mat.setMetallicFactor(weighted((m) => m?.getMetallicFactor() ?? 0));
    mat.setRoughnessFactor(weighted((m) => m?.getRoughnessFactor() ?? 0.5));
  } else if (dominant) {
    mat.setBaseColorFactor([...dominant.getBaseColorFactor().slice(0, 3), 1]);
    mat.setMetallicFactor(dominant.getMetallicFactor());
    mat.setRoughnessFactor(dominant.getRoughnessFactor());
  }
  const srcAlpha = dominant?.getAlphaMode();

  const lin = (hex) => hexToLinear(hex);
  const plain = () => { vertexColor = false; keepUV = false; clearTextures(mat); };
  switch (role) {
    case 'paint': {
      plain();
      // color 'source' keeps the source model's paint until the owner's color is known.
      const fromSource = recipe.paint.color === 'source';
      const color = fromSource ? await averageColor(dominant) : lin(recipe.paint.color);
      const metallic = recipe.paint.metallic ?? (fromSource ? dominant?.getMetallicFactor() ?? 0.5 : 0);
      mat.setBaseColorFactor([...color, 1]).setMetallicFactor(metallic).setRoughnessFactor(recipe.paint.roughness ?? 0.3);
      if (fromSource) log('paint: keeping source color', color.map((c) => c.toFixed(3)).join(','), 'metallic', metallic);
      mat.setExtension('KHR_materials_clearcoat', clearcoatExt.createClearcoat().setClearcoatFactor(1).setClearcoatRoughnessFactor(0.05));
      break;
    }
    case 'glass':
      plain();
      mat.setBaseColorFactor([0.02, 0.025, 0.03, 0.45]).setMetallicFactor(0).setRoughnessFactor(0.02)
        .setAlphaMode('BLEND').setDoubleSided(true);
      break;
    case 'chrome':
      if (!keepUV) { plain(); mat.setBaseColorFactor([0.92, 0.92, 0.94, 1]); }
      mat.setMetallicFactor(1).setRoughnessFactor(0.08);
      break;
    case 'caliper':
      plain();
      // No caliper color in the recipe keeps the source model's caliper color.
      mat.setBaseColorFactor([...(recipe.caliper ? lin(recipe.caliper) : await averageColor(dominant)), 1])
        .setMetallicFactor(0.1).setRoughnessFactor(0.35);
      break;
    case 'headlight':
    case 'taillight':
      if (!keepUV && !vertexColor) mat.setBaseColorFactor(role === 'headlight' ? [0.8, 0.8, 0.82, 1] : [0.3, 0.01, 0.01, 1]);
      mat.setEmissiveFactor([0, 0, 0]);
      // Lit look: emissive * emissiveIntensity. Strong reds wash out to orange under ACES, so tails stay lower.
      mat.setExtras(role === 'headlight'
        ? { role, emissive: [0.86, 0.93, 1], emissiveIntensity: 5 } // cool LED white, reads apart from paint
        : { role, emissive: [1, 0.005, 0.002], emissiveIntensity: 1.0 });
      break;
    case 'tire':
      // Tires are plain black rubber: drop color textures (game sidewall branding) but keep the normal map.
      vertexColor = false;
      mat.setBaseColorTexture(null).setMetallicRoughnessTexture(null).setOcclusionTexture(null);
      keepUV = !!mat.getNormalTexture();
      mat.setBaseColorFactor([0.025, 0.025, 0.027, 1]).setMetallicFactor(0).setRoughnessFactor(0.85);
      break;
    case 'badge':
      if (recipe.badges !== 'keep') { plain(); mat.setBaseColorFactor([0.85, 0.85, 0.87, 1]).setMetallicFactor(1).setRoughnessFactor(0.2); }
      break;
    default:
      break;
  }
  if (role !== 'headlight' && role !== 'taillight') { mat.setEmissiveFactor([0, 0, 0]); mat.setEmissiveTexture(null); }
  if (role !== 'glass') {
    // Cutouts (grilles, labels) stay as alpha masks; nothing else is transparent.
    const cutout = keepUV && mat.getBaseColorTexture() && (srcAlpha === 'BLEND' || srcAlpha === 'MASK');
    mat.setAlphaMode(cutout ? 'MASK' : 'OPAQUE');
    if (cutout) mat.setAlphaCutoff(0.5);
    else { const f = mat.getBaseColorFactor(); mat.setBaseColorFactor([f[0], f[1], f[2], 1]); }
  }
  if (!mat.getExtras().role) mat.setExtras({ role });
  return { mat, keepUV, vertexColor };
}

function copyPBR(dst, src) {
  const name = dst.getName();
  dst.copy(src);
  dst.setName(name);
  for (const e of dst.listExtensions()) if (!['KHR_materials_clearcoat'].includes(e.extensionName)) dst.setExtension(e.extensionName, null);
  // Only UV 0 is carried over; textures on other UV sets (usually baked AO) are dropped.
  const slots = [['BaseColor', 'Base color'], ['Normal', 'normal'], ['MetallicRoughness', 'ORM'], ['Occlusion', 'occlusion'], ['Emissive', 'emissive']];
  for (const [slot, label] of slots) {
    const info = dst[`get${slot}TextureInfo`]();
    if (dst[`get${slot}Texture`]() && info.getTexCoord() !== 0) {
      log(`note: ${src.getName()} ${label} texture uses UV ${info.getTexCoord()}; dropped`);
      dst[`set${slot}Texture`](null);
    }
  }
}

function clearTextures(mat) {
  mat.setBaseColorTexture(null).setNormalTexture(null).setMetallicRoughnessTexture(null).setOcclusionTexture(null).setEmissiveTexture(null);
}

async function averageColor(mat) {
  if (!mat) return [0.5, 0.5, 0.5];
  const f = mat.getBaseColorFactor();
  const tex = mat.getBaseColorTexture();
  if (!tex?.getImage()) return f.slice(0, 3);
  try {
    const { channels } = await sharp(Buffer.from(tex.getImage())).stats();
    return [0, 1, 2].map((k) => f[k] * srgbToLinear(channels[k].mean / 255));
  } catch { return f.slice(0, 3); }
}

function bakePrimitive(src) {
  // Every accessor is cloned first: sources often share vertex streams between instances.
  // UVs ride along until finishAttributes() decides per role whether they stay.
  const mode = src.getMode();
  const triLike = [Primitive.Mode.TRIANGLES, Primitive.Mode.TRIANGLE_STRIP, Primitive.Mode.TRIANGLE_FAN];
  if (!triLike.includes(mode)) return null;
  const p = src.clone();
  for (const t of p.listTargets()) p.removeTarget(t);
  for (const sem of p.listSemantics()) {
    const keep = ['POSITION', 'NORMAL', 'TEXCOORD_0', 'TEXCOORD_1'].includes(sem);
    p.setAttribute(sem, keep ? p.getAttribute(sem).clone() : null);
  }
  const count = p.getAttribute('POSITION').getCount();
  const idx = p.getIndices();
  if (idx) p.setIndices(idx.clone());
  else p.setIndices(doc.createAccessor().setType('SCALAR').setArray(Uint32Array.from({ length: count }, (_, i) => i)).setBuffer(root.listBuffers()[0]));
  if (mode !== Primitive.Mode.TRIANGLES) convertPrimitiveToTriangles(p);
  return p;
}

// Split a primitive per triangle by classify(centroid) -> class index. Returns an array by class
// (null where empty); the input is reused when everything lands in one class.
function splitPrimitive(p, classify) {
  const pos = p.getAttribute('POSITION').getArray();
  const idx = p.getIndices().getArray();
  const lists = [];
  for (let t = 0; t < idx.length; t += 3) {
    const c = [0, 1, 2].map((k) => (pos[idx[t] * 3 + k] + pos[idx[t + 1] * 3 + k] + pos[idx[t + 2] * 3 + k]) / 3);
    const cls = classify(c);
    (lists[cls] ??= []).push(idx[t], idx[t + 1], idx[t + 2]);
  }
  const used = lists.map((l, i) => (l ? i : -1)).filter((i) => i >= 0);
  const out = Array.from({ length: lists.length }, () => null);
  if (used.length === 1) { out[used[0]] = p; return out; }
  for (const i of used) {
    const q = p.clone();
    q.setIndices(doc.createAccessor().setType('SCALAR').setArray(Uint32Array.from(lists[i])).setBuffer(root.listBuffers()[0]));
    out[i] = compactPrimitive(q);
  }
  p.dispose();
  return out;
}

function lampAnchors(list) {
  const out = {};
  for (const [role, kind, outer] of [['headlight', 'head', Math.max], ['taillight', 'tail', Math.min]]) {
    for (const [side, sgn] of [['l', 1], ['r', -1]]) {
      let a = 0, cx = 0, cy = 0, z = null;
      for (const pc of list) {
        if (pc.role !== role || pc.target !== 'body') continue;
        const pos = pc.prim.getAttribute('POSITION').getArray(), idx = pc.prim.getIndices().getArray();
        for (let t = 0; t < idx.length; t += 3) {
          const v = [0, 1, 2].map((j) => [0, 1, 2].map((k) => pos[idx[t + j] * 3 + k]));
          const c = [0, 1, 2].map((k) => (v[0][k] + v[1][k] + v[2][k]) / 3);
          if (Math.sign(c[0]) !== sgn) continue;
          const e1 = v[1].map((x, k) => x - v[0][k]), e2 = v[2].map((x, k) => x - v[0][k]);
          const area = Math.hypot(e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]) / 2;
          a += area; cx += c[0] * area; cy += c[1] * area;
          z = z === null ? c[2] : outer(z, c[2]);
        }
      }
      if (a > 0) out[`lamp_${kind}_${side}`] = [round(cx / a, 3), round(cy / a, 3), round(z, 3)];
    }
  }
  return out;
}

// Make a piece's attributes match its role material: UV0 only if textured, COLOR_0 only if baked.
async function finishAttributes(pc, rm) {
  const p = pc.prim;
  const n = p.getAttribute('POSITION').getCount();
  if (rm.vertexColor) {
    const colors = new Float32Array(n * 3);
    const m = pc.srcMat;
    const f = m ? m.getBaseColorFactor() : [0.5, 0.5, 0.5, 1];
    const info = m?.getBaseColorTextureInfo();
    const img = m?.getBaseColorTexture() ? await decodeTexture(m.getBaseColorTexture()) : null;
    const uv = img ? p.getAttribute(`TEXCOORD_${info.getTexCoord()}`) : null;
    const tt = info?.getExtension('KHR_texture_transform');
    const [ox, oy] = tt?.getOffset() ?? [0, 0], [sx, sy] = tt?.getScale() ?? [1, 1], rot = tt?.getRotation() ?? 0;
    const cr = Math.cos(rot), sr = Math.sin(rot);
    const e = [0, 0];
    for (let i = 0; i < n; i++) {
      let rgb = [1, 1, 1];
      if (uv) {
        uv.getElement(i, e);
        const u0 = e[0] * sx, v0 = e[1] * sy;
        rgb = sampleTexture(img, ox + cr * u0 + sr * v0, oy - sr * u0 + cr * v0);
      }
      colors[i * 3] = f[0] * rgb[0]; colors[i * 3 + 1] = f[1] * rgb[1]; colors[i * 3 + 2] = f[2] * rgb[2];
    }
    // Light-emitting source parts often carry a placeholder color (teal, purple); unlit they should
    // read as a lamp: clear white in front, deep red at the back.
    const lamp = { headlight: [0.85, 0.85, 0.85], taillight: [0.45, 0.01, 0.01] }[pc.role];
    if (lamp && m?.getEmissiveFactor().some((v) => v > 0) && !m.getBaseColorTexture()) for (let i = 0; i < n; i++) colors.set(lamp, i * 3);
    p.setAttribute('COLOR_0', doc.createAccessor().setType('VEC3').setArray(colors).setBuffer(root.listBuffers()[0]));
  }
  if (!rm.keepUV) p.setAttribute('TEXCOORD_0', null);
  else if (!p.getAttribute('TEXCOORD_0')) p.setAttribute('TEXCOORD_0', doc.createAccessor().setType('VEC2').setArray(new Float32Array(n * 2)).setBuffer(root.listBuffers()[0]));
  p.setAttribute('TEXCOORD_1', null);
}

async function decodeTexture(tex) {
  if (!textureCache.has(tex)) {
    textureCache.set(tex, (async () => {
      try {
        const { data, info } = await sharp(Buffer.from(tex.getImage())).removeAlpha().raw().toBuffer({ resolveWithObject: true });
        return { data, w: info.width, h: info.height, ch: info.channels };
      } catch { return null; }
    })());
  }
  return textureCache.get(tex);
}
function sampleTexture(img, u, v) {
  if (!img) return [1, 1, 1];
  // Bilinear, repeat wrap, linear output.
  const x = (u - Math.floor(u)) * img.w - 0.5, y = (v - Math.floor(v)) * img.h - 0.5;
  const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
  const px = (xx, yy) => (((yy % img.h) + img.h) % img.h * img.w + (((xx % img.w) + img.w) % img.w)) * img.ch;
  const out = [0, 0, 0];
  for (const [dx, dy, wgt] of [[0, 0, (1 - fx) * (1 - fy)], [1, 0, fx * (1 - fy)], [0, 1, (1 - fx) * fy], [1, 1, fx * fy]]) {
    const o = px(x0 + dx, y0 + dy);
    for (let k = 0; k < 3; k++) out[k] += SRGB[img.data[o + k]] * wgt;
  }
  return out;
}

function simplifyToBudget() {
  // Spend reduction where it shows least: interior first, paint and glass last.
  // lockBorder keeps open edges (panel gaps, glass outlines, silhouettes) in place.
  // ratio = min(1, k * weight): with typical k ~0.3-0.5, paint and glass stay whole (reflections on
  // a decimated body look mottled), lights lose a little, interior and trim take most of the cut.
  const weight = { interior: 0.15, trim: 0.6, badge: 0.6, tire: 0.2, rim: 0.6, caliper: 1, chrome: 1.5, headlight: 2, taillight: 2, glass: 3, paint: 4 };
  const prims = [];
  for (const mesh of root.listMeshes()) for (const p of mesh.listPrimitives()) prims.push(p);
  const roleOf = (p) => p.getMaterial()?.getName();
  let total = prims.reduce((a, p) => a + triCount(p), 0);
  const errors = [0.0005, 0.001, 0.002, 0.004, 0.008, 0.015, 0.03];
  // Paint and glass never take more than ~2 mm per meter of mesh radius: past that, reflections show
  // dents. Whatever they can't give up, the other roles absorb in the next pass. Only the last pass
  // relaxes this, if the budget can't be met otherwise.
  const SMOOTH = ['paint', 'glass'];
  // Each pass water-fills the budget over the current counts: ratio = min(1, k * weight).
  // Pass 1 locks all open borders; passes 2-3 unlock all but paint and glass; pass 4 unlocks everything.
  for (let pass = 0; pass < 4 && total > BUDGET; pass++) {
    const maxError = (p) => (SMOOTH.includes(roleOf(p)) && pass < 3 ? 0.002 : 0.03);
    const stuck = (p) => SMOOTH.includes(roleOf(p)) && pass > 0 && pass < 3; // already at its error cap
    const tris = prims.map(triCount);
    // Per-wheel floors keep tires round (and touching the ground) however small k gets.
    const FLOOR = { tire: 2000, rim: 2500, caliper: 400 };
    const ratioOf = (p, k, t) => (stuck(p) ? 1 : Math.max(Math.min(1, k * (weight[roleOf(p)] ?? 0.6)), Math.min(1, (FLOOR[roleOf(p)] ?? 0) / t)));
    let lo = 0, hi = 50;
    for (let it = 0; it < 50; it++) {
      const k = (lo + hi) / 2;
      const sum = prims.reduce((a, p, i) => a + tris[i] * ratioOf(p, k, tris[i]), 0);
      if (sum > BUDGET * 0.97) hi = k; else lo = k;
    }
    if (pass === 3) log('warn: budget needs paint/glass simplified past the smooth limit');
    prims.forEach((p, i) => {
      const target = tris[i] * ratioOf(p, lo, tris[i]);
      if (target >= tris[i] * 0.999) return;
      const lockBorder = pass === 0 || (pass < 3 && SMOOTH.includes(roleOf(p)));
      for (const error of errors.filter((e) => e <= maxError(p))) {
        // simplifyPrimitive's ratio is relative to the current count, so aim at the absolute target.
        const ratio = Math.min(1, target / triCount(p));
        simplifyWithNormals(p, ratio, error, lockBorder, SMOOTH.includes(roleOf(p)));
        if (triCount(p) <= target * 1.05) break;
      }
    });
    total = prims.reduce((a, p) => a + triCount(p), 0);
    log(`simplify pass ${pass + 1}: ${total} triangles`);
  }
}

// meshopt simplification that also weighs vertex normals, so shading on curved panels survives
// (position-only simplification leaves long triangles whose normals read as dents in reflections).
function simplifyWithNormals(p, ratio, error, lockBorder, smooth) {
  const indices = Uint32Array.from(p.getIndices().getArray());
  const pos = p.getAttribute('POSITION').getArray();
  const nrm = p.getAttribute('NORMAL')?.getArray() ?? new Float32Array(pos.length);
  const target = Math.floor((indices.length / 3) * ratio) * 3;
  const flags = [...(lockBorder ? ['LockBorder'] : []), ...(smooth ? ['RegularizeLight'] : [])];
  const w = smooth ? 1 : 0.3;
  const [out] = MeshoptSimplifier.simplifyWithAttributes(indices, Float32Array.from(pos), 3, Float32Array.from(nrm), 3, [w, w, w], null, target, error, flags);
  if (out.length === indices.length) return;
  p.setIndices(doc.createAccessor().setType('SCALAR').setArray(Uint32Array.from(out)).setBuffer(root.listBuffers()[0]));
  compactPrimitive(p);
}

async function resizeTextures(max) {
  for (const tex of root.listTextures()) {
    const size = tex.getSize();
    if (!size || (size[0] <= max && size[1] <= max)) continue;
    const img = sharp(Buffer.from(tex.getImage())).resize(max, max, { fit: 'inside' });
    const buf = tex.getMimeType() === 'image/jpeg' ? await img.jpeg({ quality: 92 }).toBuffer() : await img.png().toBuffer();
    tex.setImage(new Uint8Array(buf));
    log(`texture ${tex.getName() || '?'} ${size.join('x')} -> max ${max}`);
  }
}

// --- small math (column-major 4x4, like glTF) -------------------------------------------------------
function mul(a, b) {
  const o = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return o;
}
function translation([x, y, z]) { return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]; }
function scaling(v) { return [v, 0, 0, 0, 0, v, 0, 0, 0, 0, v, 0, 0, 0, 0, 1]; }
function axis(s) {
  const m = /^([+-])([xyz])$/.exec(s);
  if (!m) die(`bad axis "${s}" (use +x, -z, ...)`);
  const v = [0, 0, 0]; v['xyz'.indexOf(m[2])] = m[1] === '-' ? -1 : 1; return v;
}
function axesMatrix({ up, nose }) {
  // Rows of R are the source vectors that land on +X, +Y, +Z.
  const u = axis(up), n = axis(nose);
  const x = [u[1] * n[2] - u[2] * n[1], u[2] * n[0] - u[0] * n[2], u[0] * n[1] - u[1] * n[0]];
  if (!x.some(Boolean)) die('axes.up and axes.nose must differ');
  const rows = [x, u, n];
  const o = new Array(16).fill(0);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) o[c * 4 + r] = rows[r][c];
  o[15] = 1;
  return o;
}
function primBounds(prim, m) {
  const pos = prim.getAttribute('POSITION');
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  const v = [0, 0, 0];
  for (let i = 0, n = pos.getCount(); i < n; i++) {
    pos.getElement(i, v);
    for (let r = 0; r < 3; r++) {
      const w = m[r] * v[0] + m[4 + r] * v[1] + m[8 + r] * v[2] + m[12 + r];
      if (w < min[r]) min[r] = w;
      if (w > max[r]) max[r] = w;
    }
  }
  return { min, max };
}
function unionBounds(list) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const b of list) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], b.min[k]); max[k] = Math.max(max[k], b.max[k]); }
  return { min, max };
}
function countSceneTris(sc) {
  let t = 0;
  sc.traverse((n) => n.getMesh()?.listPrimitives().forEach((p) => (t += triCount(p))));
  return t;
}
function srgbToLinear(c) { return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }
function hexToLinear(hex) { return [1, 3, 5].map((i) => srgbToLinear(parseInt(hex.slice(i, i + 2), 16) / 255)); }
function round(v, d = 3) { return Math.round(v * 10 ** d) / 10 ** d; }
function sortKeys(o) { return Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]])); }
function findSource(dir) {
  const MODEL = /\.(glb|gltf|fbx|obj|blend)$/i;
  const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]));
  if (!existsSync(dir)) die(`${id}: no source yet. Download it into twin/cars/source/${id}/`);
  let files = walk(dir).filter((f) => MODEL.test(f));
  const zip = walk(dir).find((f) => /\.zip$/i.test(f));
  if (!files.length && zip) {
    log('unzipping', relative(dir, zip));
    execFileSync('unzip', ['-o', '-q', zip, '-d', join(dir, 'unzipped')]);
    files = walk(dir).filter((f) => MODEL.test(f));
  }
  // Prefer glTF over the rest; Sketchfab zips hold scene.gltf next to textures/.
  const rank = (f) => ['.glb', '.gltf', '.fbx', '.blend', '.obj'].indexOf(extname(f).toLowerCase());
  files.sort((a, b) => rank(a) - rank(b) || a.length - b.length);
  if (!files.length) die(`${id}: no .glb/.gltf/.fbx/.obj/.blend (or .zip) in ${dir}`);
  if (files.length > 1) log('several model files found; using', relative(dir, files[0]), '(set "source" in the recipe to pick another)');
  return files[0];
}
function die(msg) { console.error(`prep-car: ${msg}`); process.exit(1); }
