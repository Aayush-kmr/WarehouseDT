// Print a source model's node tree, materials and triangle counts, to write its recipe.
// Usage: node scripts/inspect.mjs <file.glb|gltf>
import { getBounds } from '@gltf-transform/core';
import { openDocument, triCount } from './lib.mjs';

const doc = await openDocument(process.argv[2]);
const root = doc.getRoot();
const scene = root.getDefaultScene() ?? root.listScenes()[0];
const walk = (node, depth) => {
  const mesh = node.getMesh();
  const info = mesh
    ? `  [${mesh.listPrimitives().map((p) => `${p.getMaterial()?.getName() ?? '-'}:${triCount(p)}`).join(', ')}]`
    : '';
  console.log(`${'  '.repeat(depth)}${node.getName() || '(unnamed)'}${info}`);
  node.listChildren().forEach((c) => walk(c, depth + 1));
};
scene.listChildren().forEach((n) => walk(n, 0));
const b = getBounds(scene);
console.log('\nbounds min', b.min.map((v) => v.toFixed(3)), 'max', b.max.map((v) => v.toFixed(3)));
console.log('materials:', root.listMaterials().map((m) => m.getName()).join(', '));
console.log('textures:', root.listTextures().map((t) => `${t.getName() || t.getURI()} ${t.getSize()?.join('x')} ${t.getMimeType()}`).join('\n  '));
let total = 0;
root.listMeshes().forEach((m) => m.listPrimitives().forEach((p) => (total += triCount(p))));
console.log('triangles (unique meshes):', total);
console.log('extensions used:', root.listExtensionsUsed().map((e) => e.extensionName).join(', '));
