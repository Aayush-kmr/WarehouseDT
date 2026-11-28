// Summarize a source model to write its recipe: bounds, triangles per material with example nodes.
// Usage: node scripts/inspect.mjs <file.glb|gltf> [--tree] [--match <regex>]
//   --tree           also print the full node tree
//   --match <regex>  list every mesh node whose name or material matches, with its center
import { getBounds } from '@gltf-transform/core';
import { openDocument, triCount } from './lib.mjs';

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith('--') && args[args.indexOf(a) - 1] !== '--match');
const match = args.includes('--match') ? new RegExp(args[args.indexOf('--match') + 1], 'i') : null;
const doc = await openDocument(file);
const root = doc.getRoot();
const scene = root.getDefaultScene() ?? root.listScenes()[0];
const nameOf = (n) => n.getName() || '(unnamed)';
const pathOf = (n) => { const p = []; for (let x = n; x; x = x.getParentNode()) p.unshift(nameOf(x)); return p; };

if (args.includes('--tree')) {
  const walk = (node, depth) => {
    const mesh = node.getMesh();
    const info = mesh ? `  [${mesh.listPrimitives().map((p) => `${p.getMaterial()?.getName() ?? '-'}:${triCount(p)}`).join(', ')}]` : '';
    console.log(`${'  '.repeat(depth)}${nameOf(node)}${info}`);
    node.listChildren().forEach((c) => walk(c, depth + 1));
  };
  scene.listChildren().forEach((n) => walk(n, 0));
}

const b = getBounds(scene);
console.log('bounds min', b.min.map((v) => v.toFixed(3)).join(' '), ' max', b.max.map((v) => v.toFixed(3)).join(' '));
console.log('top level:', scene.listChildren().map(nameOf).join(', '));

const byMat = new Map();
let total = 0;
scene.traverse((n) => {
  const mesh = n.getMesh();
  if (!mesh) return;
  for (const prim of mesh.listPrimitives()) {
    const mat = prim.getMaterial();
    const k = mat?.getName() || '(no name)';
    const e = byMat.get(k) ?? { tris: 0, nodes: new Set(), mat };
    const t = triCount(prim);
    e.tris += t; total += t;
    e.nodes.add(pathOf(n).slice(-2).join('/'));
    byMat.set(k, e);
    if (match && (match.test(nameOf(n)) || match.test(k))) {
      const c = getBounds(n);
      console.log(`  match ${pathOf(n).join('/')} [${k}] ${t} tris center ${c.min.map((v, i) => ((v + c.max[i]) / 2).toFixed(3)).join(' ')}`);
    }
  }
});
console.log(`scene triangles (instances counted): ${total}`);
// Game exports often share one long prefix across names; show it once.
const names = [...byMat.keys()];
// Use the longest prefix shared by most names (one-off names like "gold" are ignored).
const lcp = (a, n) => { let i = 0; while (i < a.length && a[i] === n[i]) i++; return a.slice(0, i); };
const long = names.filter((n) => n.length > 24);
let prefix = long.length > 2 ? long.reduce(lcp) : '';
if (prefix.length < 8 || long.length < names.length / 2) prefix = '';
if (prefix) console.log(`material name prefix: "${prefix}"`);
console.log('\n   tris  material :: color / metal / rough / alpha / textures :: example nodes');
for (const [k, e] of [...byMat].sort((x, y) => y[1].tris - x[1].tris)) {
  const m = e.mat;
  const desc = m
    ? `${m.getBaseColorFactor().map((v) => v.toFixed(2)).join(',')} m${m.getMetallicFactor().toFixed(1)} r${m.getRoughnessFactor().toFixed(1)} ${m.getAlphaMode()} ${['BaseColor', 'Normal', 'MetallicRoughness', 'Emissive'].filter((s) => m[`get${s}Texture`]()).map((s) => s[0]).join('') || '-'}${m.getEmissiveFactor().some((v) => v > 0) ? ' emissive' : ''}`
    : '';
  const nodes = [...e.nodes];
  const short = (x) => (prefix ? x.split(prefix).join('…') : x);
  console.log(`${String(e.tris).padStart(8)}  ${short(k)} :: ${desc} :: ${nodes.slice(0, 3).map(short).map((x) => x.slice(0, 70)).join(' ; ')}${nodes.length > 3 ? ` (+${nodes.length - 3})` : ''}`);
}
console.log('\nextensions:', root.listExtensionsUsed().map((x) => x.extensionName).join(', '));
