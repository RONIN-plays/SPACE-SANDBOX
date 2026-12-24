import {
  GLSL3, LinearFilter, Mesh, NoBlending, OrthographicCamera, PlaneGeometry, RawShaderMaterial,
  RepeatWrapping, Scene, WebGL3DRenderTarget, type Data3DTexture, type WebGLRenderer,
} from 'three';
import { HASHES } from './glsl';

/**
 * Tiling 3-D textures computed once on the GPU. Evaluating hashes per pixel per octave costs several
 * times more on integrated graphics than one filtered fetch, and compiles far slower under D3D.
 *   noise   64^3  16 cells   value + gradient, packed to 0..1
 *   crater 128^3   8 cells   height + gradient, packed to 0..1
 *   cells  128^3  10 cells   nearest distance, and gap to the second nearest
 */
export const volumes = {
  noise: { value: null as Data3DTexture | null },
  crater: { value: null as Data3DTexture | null },
  cells: { value: null as Data3DTexture | null },
};
let targets: WebGL3DRenderTarget[] = [];

const fragment = (body: string) => /* glsl */ `
precision highp float; precision highp int;
in vec2 vUv; out vec4 o; uniform float uZ;
${HASHES}
void main() { vec3 u = vec3(vUv, uZ); ${body} }
`;
const NOISE = 'o = noised(u * 16.0, 16) * vec4(1.0, 0.25, 0.25, 0.25) * 0.5 + 0.5;';
const CRATER = 'vec4 c = craters(u * 8.0, 8); o = clamp(c * vec4(1.5, 0.6, 0.6, 0.6), -1.0, 1.0) * 0.5 + 0.5;';
const CELLS = `
  vec3 x = u * 10.0; ivec3 b = ivec3(floor(x)); vec2 d = vec2(9.0);
  for (int k = 0; k < 27; k++) {
    ivec3 c = b + ivec3(k % 3, (k / 3) % 3, k / 9) - 1;
    float e = length(vec3(c) + 0.5 + 0.72 * (hash33(wrap(c, 10)) - 0.5) - x);
    if (e < d.x) d = vec2(e, d.x); else d.y = min(d.y, e);
  }
  o = vec4(d.x, d.y - d.x, 0.0, 1.0);`;

export function ensureVolumes(renderer: WebGLRenderer): void {
  if (targets.length) return;
  const scene = new Scene(), camera = new OrthographicCamera();
  const quad = new Mesh(new PlaneGeometry(2, 2));
  quad.frustumCulled = false;
  scene.add(quad);
  const before = renderer.getRenderTarget();
  const make = (size: number, body: string) => {
    const rt = new WebGL3DRenderTarget(size, size, size, {
      depthBuffer: false, minFilter: LinearFilter, magFilter: LinearFilter,
      wrapS: RepeatWrapping, wrapT: RepeatWrapping,
    });
    rt.texture.wrapR = RepeatWrapping;
    const m = new RawShaderMaterial({
      glslVersion: GLSL3, depthTest: false, depthWrite: false, blending: NoBlending, uniforms: { uZ: { value: 0 } },
      vertexShader: 'in vec3 position; in vec2 uv; out vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: fragment(body),
    });
    quad.material = m as never;
    for (let z = 0; z < size; z++) {
      m.uniforms.uZ.value = (z + 0.5) / size;
      m.uniformsNeedUpdate = true;
      renderer.setRenderTarget(rt, z);
      renderer.render(scene, camera);
    }
    m.dispose();
    targets.push(rt);
    return rt.texture as unknown as Data3DTexture;
  };
  volumes.noise.value = make(64, NOISE);
  volumes.crater.value = make(128, CRATER);
  volumes.cells.value = make(128, CELLS);
  renderer.setRenderTarget(before);
  quad.geometry.dispose();
}

export function disposeVolumes(): void {
  for (const t of targets) t.dispose();
  targets = [];
  volumes.noise.value = volumes.crater.value = volumes.cells.value = null;
}
