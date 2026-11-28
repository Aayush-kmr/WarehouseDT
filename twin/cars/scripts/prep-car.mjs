// Source car model -> twin/cars/<model>.glb, ready for the twin scene.
//
//   node scripts/prep-car.mjs <model> [--no-ktx] [--keep-work]
//
// Output contract (what twin-scene can rely on):
//   - meters, Y up, nose along +Z, footprint centered on x = z = 0, tires touching y = 0
//   - car's right side is -X, left side is +X (nose +Z, up +Y)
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
  convertPrimitiveToTriangles, dequantize, joinPrimitives, meshopt, normals, prune, simplifyPrimitive,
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

const BUDGET = recipe.budget ?? 150_000;
const MAX_BYTES = 8 * 1024 * 1024;
const WHEELS = ['wheel_fl', 'wheel_fr', 'wheel_rl', 'wheel_rr'];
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
  for (const [re, role] of recipe.nodeRoles ?? []) if (names.some((n) => re.test(n))) return role;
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

// Wheels: group matching parts (not calipers) by quadrant.
const wheelParts = Object.fromEntries(WHEELS.map((w) => [w, []]));
if (recipe.wheels) {
  for (const inst of instances) {
    if (inst.role === 'caliper' || inst.role === 'interior') continue;
    if (!inst.path.some((n) => n && recipe.wheels.test(n))) continue;
    const cx = (inst.bounds.min[0] + inst.bounds.max[0]) / 2 - center[0];
    const cz = (inst.bounds.min[2] + inst.bounds.max[2]) / 2 - center[1];
    inst.wheel = `wheel_${cz > 0 ? 'f' : 'r'}${cx > 0 ? 'l' : 'r'}`; // +X is the car's left
    wheelParts[inst.wheel].push(inst);
  }
  const missing = WHEELS.filter((w) => !wheelParts[w].length);
  if (missing.length) die(`wheels regex matched nothing for ${missing.join(', ')}`);
} else {
  log('warn: no wheels regex in recipe; wheels stay part of the body');
}
const wheelInsts = instances.filter((i) => i.wheel);
const groundY = (wheelInsts.length ? unionBounds(wheelInsts.map((i) => i.bounds)) : carB).min[1];

// Scale to the official length.
const s = recipe.spec.length / lengthRaw;
const toCar = mul(translation([-s * center[0], -s * groundY, -s * center[1]]), mul(scaling(s), R));
const wheelCenter = {};
for (const w of WHEELS) {
  if (!wheelParts[w].length) continue;
  const b = unionBounds(wheelParts[w].map((i) => i.bounds));
  wheelCenter[w] = [0, 1, 2].map((k) => ((b.min[k] + b.max[k]) / 2 - [center[0], groundY, center[1]][k]) * s);
}
log(`scale ${s.toFixed(5)} (raw length ${lengthRaw.toFixed(4)} -> ${recipe.spec.length} m)`);

// --- 4. Role materials ------------------------------------------------------------------------------
const clearcoatExt = doc.createExtension(KHRMaterialsClearcoat);
const roleMats = {};
for (const role of ROLE_NAMES) {
  const members = instances.filter((i) => i.role === role);
  if (!members.length) continue;
  roleMats[role] = await makeRoleMaterial(role, members);
}

// --- 5. Bake transforms, rebuild hierarchy, join per role -------------------------------------------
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
const groups = new Map();
for (const inst of instances) {
  const { mat, keepUV, vertexColor } = roleMats[inst.role];
  const p = bakePrimitive(inst.prim, keepUV);
  if (!p) continue;
  const local = inst.wheel ? mul(translation(wheelCenter[inst.wheel].map((v) => -v)), toCar) : toCar;
  transformPrimitive(p, mul(local, inst.world));
  if (vertexColor) setColor(p, vertexColor.get(inst.srcMat));
  p.setMaterial(mat);
  const key = `${inst.wheel ?? 'body'}|${inst.role}`;
  if (!groups.has(key)) groups.set(key, []);
  groups.get(key).push(p);
}
for (const [key, prims] of groups) {
  const [target] = key.split('|');
  const joined = prims.length > 1 ? joinPrimitives(prims) : prims[0];
  if (prims.length > 1) prims.forEach((p) => p.dispose());
  targets[target].getMesh().addPrimitive(joined);
}
for (const n of scene.listChildren()) scene.removeChild(n);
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
const final = unionBounds(instances.map((i) => ({ min: i.bounds.min, max: i.bounds.max })));
const noMirror = recipe.mirrors ? unionBounds(instances.filter((i) => !i.path.some((n) => n && recipe.mirrors.test(n))).map((i) => i.bounds)) : final;
const measured = {
  length: round((final.max[2] - final.min[2]) * s),
  width: round((final.max[0] - final.min[0]) * s),
  widthNoMirrors: round((noMirror.max[0] - noMirror.min[0]) * s),
  height: round((final.max[1] - groundY) * s),
};
const pct = (a, b) => (b ? round(((a - b) / b) * 100, 2) : null);
const entry = {
  source: recipe.source, sourceTriangles: sourceTris, spec: recipe.spec,
  prep: {
    triangles: outTris, bytes, scale: round(s, 5),
    materials: outDoc.getRoot().listMaterials().map((m) => m.getName()),
    wheels: WHEELS.filter((w) => wheelCenter[w]),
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
  const sameTextures = new Set(srcMats.map(texKey)).size === 1;
  const textured = ['tire', 'rim', 'trim', 'interior', 'headlight', 'taillight', 'chrome'].includes(role)
    || (role === 'badge' && recipe.badges === 'keep');
  let keepUV = false;
  let vertexColor = null;
  const weighted = (fn) => { let t = 0, w = 0; for (const [m, n] of byMat) { t += fn(m) * n; w += n; } return t / w; };

  if (textured && sameTextures && dominant) {
    copyPBR(mat, dominant);
    keepUV = [mat.getBaseColorTexture(), mat.getNormalTexture(), mat.getMetallicRoughnessTexture(), mat.getOcclusionTexture(), mat.getEmissiveTexture()].some(Boolean);
  } else if (srcMats.length > 1) {
    // Mixed members: keep each member's look as a per-vertex color, average the rest.
    vertexColor = new Map();
    for (const m of srcMats) vertexColor.set(m, await averageColor(m));
    mat.setBaseColorFactor([1, 1, 1, 1]);
    mat.setMetallicFactor(weighted((m) => m?.getMetallicFactor() ?? 0));
    mat.setRoughnessFactor(weighted((m) => m?.getRoughnessFactor() ?? 0.5));
  } else if (dominant) {
    mat.setBaseColorFactor([...(await averageColor(dominant)), 1]);
    mat.setMetallicFactor(dominant.getMetallicFactor());
    mat.setRoughnessFactor(dominant.getRoughnessFactor());
  }

  const lin = (hex) => hexToLinear(hex);
  switch (role) {
    case 'paint': {
      vertexColor = null; keepUV = false;
      clearTextures(mat);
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
      vertexColor = null; keepUV = false; clearTextures(mat);
      mat.setBaseColorFactor([0.02, 0.025, 0.03, 0.45]).setMetallicFactor(0).setRoughnessFactor(0.02)
        .setAlphaMode('BLEND').setDoubleSided(true);
      break;
    case 'chrome':
      if (!keepUV) { vertexColor = null; mat.setBaseColorFactor([0.92, 0.92, 0.94, 1]); }
      mat.setMetallicFactor(1).setRoughnessFactor(0.08);
      break;
    case 'caliper':
      vertexColor = null; keepUV = false; clearTextures(mat);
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
        ? { role, emissive: [1, 0.93, 0.82], emissiveIntensity: 5 }
        : { role, emissive: [1, 0.02, 0.01], emissiveIntensity: 1.6 });
      break;
    case 'tire':
      if (!keepUV && !vertexColor) mat.setBaseColorFactor([0.025, 0.025, 0.027, 1]);
      mat.setMetallicFactor(0).setRoughnessFactor(Math.max(0.75, mat.getRoughnessFactor()));
      break;
    case 'badge':
      if (recipe.badges !== 'keep') {
        vertexColor = null; keepUV = false; clearTextures(mat);
        mat.setBaseColorFactor([0.85, 0.85, 0.87, 1]).setMetallicFactor(1).setRoughnessFactor(0.2);
      }
      break;
    default:
      break;
  }
  if (role !== 'headlight' && role !== 'taillight') { mat.setEmissiveFactor([0, 0, 0]); mat.setEmissiveTexture(null); }
  if (role !== 'glass' && mat.getAlphaMode() === 'BLEND' && !keepUV) mat.setAlphaMode('OPAQUE');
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

function bakePrimitive(src, keepUV) {
  // Every accessor is cloned first: sources often share vertex streams between instances.
  const mode = src.getMode();
  const triLike = [Primitive.Mode.TRIANGLES, Primitive.Mode.TRIANGLE_STRIP, Primitive.Mode.TRIANGLE_FAN];
  if (!triLike.includes(mode)) return null;
  const p = src.clone();
  for (const t of p.listTargets()) p.removeTarget(t);
  for (const sem of p.listSemantics()) {
    const keep = sem === 'POSITION' || sem === 'NORMAL' || (keepUV && sem === 'TEXCOORD_0');
    p.setAttribute(sem, keep ? p.getAttribute(sem).clone() : null);
  }
  const count = p.getAttribute('POSITION').getCount();
  if (keepUV && !p.getAttribute('TEXCOORD_0')) {
    p.setAttribute('TEXCOORD_0', doc.createAccessor().setType('VEC2').setArray(new Float32Array(count * 2)).setBuffer(root.listBuffers()[0]));
  }
  const idx = p.getIndices();
  if (idx) p.setIndices(idx.clone());
  else p.setIndices(doc.createAccessor().setType('SCALAR').setArray(Uint32Array.from({ length: count }, (_, i) => i)).setBuffer(root.listBuffers()[0]));
  if (mode !== Primitive.Mode.TRIANGLES) convertPrimitiveToTriangles(p);
  return p;
}

function setColor(p, rgb) {
  const n = p.getAttribute('POSITION').getCount();
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) arr.set(rgb, i * 3);
  p.setAttribute('COLOR_0', doc.createAccessor().setType('VEC3').setArray(arr).setBuffer(root.listBuffers()[0]));
}

function simplifyToBudget() {
  // Spend reduction where it shows least: interior first, paint and glass last.
  // lockBorder keeps open edges (panel gaps, glass outlines, silhouettes) in place.
  const weight = { interior: 0.25, trim: 0.5, tire: 0.6, rim: 0.7, caliper: 0.7, chrome: 0.8, badge: 0.5, headlight: 0.9, taillight: 0.9, glass: 1, paint: 1 };
  const prims = [];
  for (const mesh of root.listMeshes()) for (const p of mesh.listPrimitives()) prims.push(p);
  const roleOf = (p) => p.getMaterial()?.getName();
  let total = prims.reduce((a, p) => a + triCount(p), 0);
  if (total <= BUDGET) return;
  // Water-fill: ratio_role = min(1, k * weight); find k so the sum hits the budget.
  const tris = prims.map(triCount);
  let lo = 0, hi = 4;
  for (let it = 0; it < 40; it++) {
    const k = (lo + hi) / 2;
    const sum = prims.reduce((a, p, i) => a + tris[i] * Math.min(1, k * (weight[roleOf(p)] ?? 0.6)), 0);
    if (sum > BUDGET * 0.97) hi = k; else lo = k;
  }
  const errors = [0.0005, 0.001, 0.002, 0.004, 0.008, 0.015, 0.03];
  for (let pass = 0; pass < 2 && total > BUDGET; pass++) {
    prims.forEach((p, i) => {
      const ratio = Math.min(1, lo * (weight[roleOf(p)] ?? 0.6)) * (pass ? 0.85 : 1);
      if (ratio >= 0.999) return;
      const target = tris[i] * ratio;
      const lockBorder = pass === 0 || ['paint', 'glass'].includes(roleOf(p));
      for (const error of errors) {
        simplifyPrimitive(p, { simplifier: MeshoptSimplifier, ratio, error, lockBorder });
        if (triCount(p) <= target * 1.05) break;
      }
    });
    total = prims.reduce((a, p) => a + triCount(p), 0);
    log(`simplify pass ${pass + 1}: ${total} triangles`);
  }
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
