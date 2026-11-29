import * as THREE from 'three';

/** Objects (and lights) on this layer show up in the floor reflection. */
export const REFLECT_LAYER = 3;
/** Low-poly stand-ins seen only by the reflection (real car bodies stay out of that pass). */
export const PROXY_REFLECT_LAYER = 4;
/** Shadow casters: shadow cameras render only this layer (car proxies, couch, props). */
export const SHADOW_LAYER = 5;

/**
 * Low-resolution planar reflection for the polished concrete floor. The scene is mirrored about
 * y = 0 into a half-resolution target (only REFLECT_LAYER objects), and the floor shader blends it
 * in by Fresnel, blurred by roughness through the target's mip chain.
 */
export class FloorReflection {
  enabled = true;
  strength = 0.35;
  private target: THREE.WebGLRenderTarget;
  private virtual = new THREE.PerspectiveCamera();
  private matrix = new THREE.Matrix4();
  private uniforms = {
    uReflTex: { value: null as THREE.Texture | null },
    uReflMatrix: { value: new THREE.Matrix4() },
    uReflStrength: { value: 0 },
  };
  private floor?: THREE.Mesh;

  constructor(
    private gl: THREE.WebGLRenderer,
    private scene: THREE.Scene,
    private camera: THREE.PerspectiveCamera,
  ) {
    this.target = new THREE.WebGLRenderTarget(256, 256, {
      type: THREE.HalfFloatType,
      generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter,
      magFilter: THREE.LinearFilter,
    });
    this.uniforms.uReflTex.value = this.target.texture;
    this.virtual.layers.set(REFLECT_LAYER);
    this.virtual.layers.enable(PROXY_REFLECT_LAYER);
  }

  setSize(w: number, h: number): void {
    this.target.setSize(Math.max(64, Math.floor(w / 2)), Math.max(64, Math.floor(h / 2)));
  }

  /** Patch the floor's material to sample the reflection. */
  attach(floor: THREE.Mesh): void {
    this.floor = floor;
    const mat = floor.material as THREE.MeshStandardMaterial;
    const u = this.uniforms;
    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, u);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nuniform mat4 uReflMatrix;\nvarying vec4 vReflCoord;')
        .replace(
          '#include <project_vertex>',
          '#include <project_vertex>\nvReflCoord = uReflMatrix * modelMatrix * vec4(transformed, 1.0);',
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          '#include <common>\nuniform sampler2D uReflTex;\nuniform float uReflStrength;\nvarying vec4 vReflCoord;',
        )
        .replace(
          '#include <opaque_fragment>',
          /* glsl */ `
          {
            vec2 ruv = vReflCoord.xy / vReflCoord.w;
            float lod = 1.0 + roughnessFactor * 6.0;
            vec3 refl = textureLod(uReflTex, ruv, lod).rgb * 0.6
                      + textureLod(uReflTex, ruv + vec2(0.0, 0.006), lod + 0.5).rgb * 0.4;
            float ndv = clamp(dot(normalize(-vViewPosition), normal), 0.0, 1.0);
            float fres = 0.18 + 0.82 * pow(1.0 - ndv, 4.0);
            float gloss = clamp(1.0 - (roughnessFactor - 0.3) * 2.2, 0.0, 1.0);
            outgoingLight += refl * uReflStrength * fres * gloss;
          }
          #include <opaque_fragment>`,
        );
    };
    mat.needsUpdate = true;
  }

  render(): void {
    const u = this.uniforms;
    if (!this.enabled || !this.floor) {
      u.uReflStrength.value = 0;
      return;
    }
    const cam = this.camera;
    cam.updateMatrixWorld();
    const camPos = new THREE.Vector3().setFromMatrixPosition(cam.matrixWorld);
    if (camPos.y <= 0.01) {
      u.uReflStrength.value = 0;
      return;
    }
    const normal = new THREE.Vector3(0, 1, 0);
    const rot = new THREE.Matrix4().extractRotation(cam.matrixWorld);
    const look = new THREE.Vector3(0, 0, -1).applyMatrix4(rot).add(camPos);
    const v = this.virtual;
    v.position.set(camPos.x, -camPos.y, camPos.z);
    v.up.set(0, 1, 0).applyMatrix4(rot).reflect(normal);
    v.lookAt(look.x, -look.y, look.z);
    v.near = cam.near;
    v.far = cam.far;
    v.updateMatrixWorld();
    v.projectionMatrix.copy(cam.projectionMatrix);

    // Texture matrix: world -> reflection UV.
    this.matrix.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
    this.matrix.multiply(v.projectionMatrix).multiply(v.matrixWorldInverse);
    u.uReflMatrix.value.copy(this.matrix);

    // Oblique near plane at the floor so nothing below it leaks in.
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, new THREE.Vector3());
    plane.applyMatrix4(v.matrixWorldInverse);
    const clip = new THREE.Vector4(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
    const p = v.projectionMatrix;
    const q = new THREE.Vector4(
      (Math.sign(clip.x) + p.elements[8]) / p.elements[0],
      (Math.sign(clip.y) + p.elements[9]) / p.elements[5],
      -1,
      (1 + p.elements[10]) / p.elements[14],
    );
    clip.multiplyScalar(2 / clip.dot(q));
    p.elements[2] = clip.x;
    p.elements[6] = clip.y;
    p.elements[10] = clip.z + 1;
    p.elements[14] = clip.w;

    const bg = this.scene.background;
    const prevTarget = this.gl.getRenderTarget();
    this.scene.background = null;
    this.floor.visible = false;
    this.gl.setRenderTarget(this.target);
    this.gl.setClearColor(0x000000, 1);
    this.gl.clear();
    this.gl.render(this.scene, v);
    this.gl.setRenderTarget(prevTarget);
    this.floor.visible = true;
    this.scene.background = bg;
    u.uReflStrength.value = this.strength;
  }
}
