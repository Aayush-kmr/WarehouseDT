import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

// All assets are local to the build folder (no CDN): models/, env/, and the KTX2 transcoder (emitted
// by Vite from three's KTX2Loader). The meshopt decoder is bundled into the JS.

let gltfLoader: GLTFLoader | undefined;

export function loaders(renderer: THREE.WebGLRenderer): GLTFLoader {
  if (gltfLoader) return gltfLoader;
  const ktx2 = new KTX2Loader().detectSupport(renderer);
  gltfLoader = new GLTFLoader().setKTX2Loader(ktx2).setMeshoptDecoder(MeshoptDecoder);
  return gltfLoader;
}

export function loadGLTF(renderer: THREE.WebGLRenderer, url: string): Promise<GLTF> {
  return loaders(renderer).loadAsync(url);
}

/** Studio HDRI (Poly Haven, CC0), prefiltered for reflections on paint and floor. */
export async function loadEnvironment(renderer: THREE.WebGLRenderer): Promise<THREE.Texture> {
  const hdr = await new HDRLoader().setDataType(THREE.HalfFloatType).loadAsync('./env/studio_small_09_1k.hdr');
  hdr.mapping = THREE.EquirectangularReflectionMapping;
  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = pmrem.fromEquirectangular(hdr).texture;
  hdr.dispose();
  pmrem.dispose();
  return env;
}
