// Compresses a raw Blender glTF export: dedup, prune, weld, meshopt, KTX2 textures.
// Usage: node model/compress.mjs <in.glb> <out.glb>   (build_warehouse.py calls this)
// KTX2: UASTC + zstd for normal maps, ETC1S for everything else; sRGB only for color slots.
import { readFileSync } from 'node:fs';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression, KHRTextureBasisu } from '@gltf-transform/extensions';
import { dedup, prune, weld, meshopt, getTextureColorSpace, listTextureSlots } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer';
import { encodeToKTX2 } from 'ktx2-encoder';
import { PNG } from 'pngjs';

const [input, output] = process.argv.slice(2);
if (!input || !output) {
  console.error('usage: node model/compress.mjs <in.glb> <out.glb>');
  process.exit(2);
}

await MeshoptEncoder.ready;
await MeshoptDecoder.ready;
const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });

const doc = await io.read(input);
const before = readFileSync(input).byteLength;

const imageDecoder = async (buffer) => {
  const png = PNG.sync.read(Buffer.from(buffer));
  return { data: new Uint8Array(png.data), width: png.width, height: png.height };
};

async function ktx2(document) {
  for (const texture of document.getRoot().listTextures()) {
    if (texture.getMimeType() !== 'image/png') continue;
    const slots = listTextureSlots(texture);
    const normal = slots.some((s) => /normal/i.test(s));
    const srgb = getTextureColorSpace(texture) === 'srgb';
    const t = Date.now();
    const src = texture.getImage();
    const data = await encodeToKTX2(src, {
      imageDecoder,
      isUASTC: normal,
      isNormalMap: normal,
      needSupercompression: normal,
      isPerceptual: srgb,
      isSetKTX2SRGBTransferFunc: srgb,
      generateMipmap: true,
      qualityLevel: 230,
      compressionLevel: 2,
      isKTX2File: true,
    });
    texture.setImage(data).setMimeType('image/ktx2');
    if (texture.getURI()) texture.setURI(texture.getURI().replace(/\.png$/, '.ktx2'));
    console.log(
      `  ktx2 ${texture.getName()} [${slots.join(',')}] ${normal ? 'UASTC' : 'ETC1S'} ${srgb ? 'sRGB' : 'linear'}` +
        ` ${(src.byteLength / 1024).toFixed(0)} KB -> ${(data.byteLength / 1024).toFixed(0)} KB in ${Date.now() - t} ms`,
    );
  }
  document.createExtension(KHRTextureBasisu).setRequired(true);
}

await doc.transform(dedup(), prune({ keepAttributes: true, keepLeaves: true, keepExtras: true }), weld(), ktx2);
await doc.transform(meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
doc.createExtension(EXTMeshoptCompression).setRequired(true);

await io.write(output, doc);
const after = readFileSync(output).byteLength;
console.log(`compress: ${(before / 1e6).toFixed(2)} MB -> ${(after / 1e6).toFixed(2)} MB`);
