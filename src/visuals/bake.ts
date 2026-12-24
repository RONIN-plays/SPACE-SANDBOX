import {
  GLSL3, HalfFloatType, LinearFilter, LinearMipmapLinearFilter, Mesh, NoBlending, OrthographicCamera, PlaneGeometry,
  RawShaderMaterial, RepeatWrapping, Scene, Vector2, Vector4, WebGLRenderTarget, type Color, type IUniform, type Texture,
  type Vector3, type WebGLRenderer,
} from 'three';
import { COMMON } from './glsl';
import type { SurfaceProfile } from './profiles';
import { volumes } from './volumes';

const fragment = /* glsl */ `
precision highp float;
precision highp int;
in vec2 vUv;
layout(location = 0) out vec4 oColor;
layout(location = 1) out vec4 oSlope;
uniform vec3 uTint;
uniform vec3 uSeed;
uniform vec4 uProc;   // craters, contrast, relief, lines
uniform float uBands; // 1: gas giant belts instead of ground
${COMMON}
void main() {
  float lon = (vUv.x - 0.5) * TAU, lat = (vUv.y - 0.5) * 3.14159265359;
  vec3 p = vec3(cos(lat) * cos(lon), sin(lat), -cos(lat) * sin(lon));
  if (uBands > 0.5) {
    vec3 s1 = vec3(p.x * 3.0, p.y * 14.0, p.z * 3.0) + uSeed;
    float wob = fbm(s1, 5) * 0.05 + fbm(s1 * 4.0, 4) * 0.012;
    float y = p.y + wob * (1.0 - p.y * p.y);
    float belt = noise(vec3(y * 9.0, uSeed.xy)) * 0.6 + noise(vec3(y * 23.0, uSeed.yz)) * 0.3 + noise(vec3(y * 60.0, uSeed.zx)) * 0.12;
    vec3 c = uTint * (0.9 + uProc.y * belt) * mix(vec3(0.94, 0.9, 0.84), vec3(1.04, 1.05, 1.08), smoothstep(-0.5, 0.5, belt));
    oColor = vec4(sqrt(clamp(c, 0.0, 1.0)), 1.0);
    oSlope = vec4(0.5, 0.5, 0.0, 1.0);
    return;
  }
  vec3 g = vec3(0.0);
  float rough = 0.0, patchy = 0.0, pits = 0.0, fresh = 0.0;

  // Rolling terrain, slopes roughly constant per octave.
  mat3 back = mat3(1.0);
  vec3 q = p * 2.6 + uSeed;
  float f = 2.6;
  for (int i = 0; i < 8; i++) {
    vec4 n = noised(q);
    g += n.yzw * back * 0.045;
    rough += n.x * exp2(-0.55 * float(i)) * 0.4;
    q = ROT * q * 2.1; back = ROT * back; f *= 2.1;
  }
  vec3 w = vec3(fbm(p * 1.7 + uSeed.yzx, 5), fbm(p * 1.7 + uSeed.zxy, 5), fbm(p * 1.7 - uSeed, 5));
  patchy = fbm(p * 1.9 + w * 1.1 + uSeed * 2.0, 6) * 1.6;

  // Crater sizes follow a power law: each finer layer is denser.
  f = 2.2;
  for (int i = 0; i < 7; i++) {
    vec4 c = craters(ROT * p * f + uSeed * (1.0 + float(i)));
    c.yzw = c.yzw * ROT;
    // Thin out the coarse layers by region, so craters are not evenly spread.
    c *= uProc.x * smoothstep(-0.75, 0.0, noise(p * f * 0.45 + uSeed.zyx + float(i)) + uProc.x - 0.4) * 1.5;
    float k = i < 2 ? 0.55 : 1.0;    // big basins are shallow for their size
    g += c.yzw * 0.62 * k;
    pits += c.x * k;
    fresh += max(0.0, c.x) * smoothstep(0.35, 0.6, noise(p * f * 0.6 + float(i) * 3.0));
    f *= 1.9;
  }

  // Tectonic lineae: thin bands where warped noise crosses zero.
  float lines = 0.0;
  if (uProc.w > 0.0) for (int i = 0; i < 4; i++) {
    vec3 dir = normalize(sin(uSeed * float(i * 7 + 3)) + 0.01);
    vec4 n = noised(p * (2.0 + float(i) * 1.7) + w * 0.8 + dir * 9.0 + uSeed);
    float d = abs(n.x) / max(length(n.yzw), 0.25);
    float width = 0.010 + 0.008 * float(i);
    float l = exp(-sq(d / width));
    lines += l * smoothstep(-0.2, 0.5, noise(p * 3.1 + dir * 20.0));
    g += normalize(n.yzw + 1e-5) * sign(n.x) * l * d / width * 0.5 * uProc.w;
  }

  float tone = 1.0 + uProc.y * patchy + 0.12 * rough + 0.6 * clamp(pits, -0.12, 0.2) + 1.2 * fresh;
  // Marker colours are chosen for legibility on black, not as albedos: bring them down.
  vec3 col = uTint * 0.62 * max(tone, 0.12);
  col = mix(col, col * mix(vec3(1.08, 1.0, 0.9), vec3(0.94, 1.0, 1.06), smoothstep(-0.5, 0.5, w.x)), 0.6);
  col *= 1.0 - 0.28 * uProc.w * clamp(lines, 0.0, 1.0);
  g *= uProc.z;

  vec3 east = vec3(-sin(lon), 0.0, -cos(lon));
  vec3 north = vec3(-sin(lat) * cos(lon), cos(lat), sin(lat) * sin(lon));
  vec2 s = vec2(dot(g, east), dot(g, north));
  oColor = vec4(sqrt(clamp(col, 0.0, 1.0)), 1.0);
  oSlope = vec4(clamp(s / 1.5, -1.0, 1.0) * 0.5 + 0.5, 0.0, 1.0);
}
`;

const HEAD = 'precision highp float; precision highp int; in vec2 vUv; uniform sampler2D uSrc; uniform vec2 uGapAt; layout(location = 0) out vec4 o;';

/** Finds the flat fill that stands for never-imaged ground: rgb * weight, weight (0 in gaps). */
const findGaps = /* glsl */ `${HEAD}
vec3 gap; vec2 px;
float flatAt(vec2 uv) {
  float f = 1.0;
  for (int i = 0; i < 5; i++) {
    vec2 d = i == 0 ? vec2(0.0) : i == 1 ? vec2(6.0, 0.0) : i == 2 ? vec2(-6.0, 0.0) : i == 3 ? vec2(0.0, 6.0) : vec2(0.0, -6.0);
    vec3 e = abs(sqrt(textureLod(uSrc, uv + d * px, 0.0).rgb) - gap);
    f *= step(max(e.r, max(e.g, e.b)), 0.022);
  }
  return f;
}
void main() {
  px = 1.0 / vec2(textureSize(uSrc, 0));
  gap = sqrt(textureLod(uSrc, uGapAt, 0.0).rgb);
  float hole = flatAt(vUv);
  // Grow it past the ragged, compression-stained rim of the mosaic.
  for (int i = 0; i < 24; i++) { float a = 0.785398 * float(i); hole = max(hole, flatAt(vUv + 7.0 * float(1 + i / 8) * px * vec2(cos(a), sin(a)))); }
  o = vec4(textureLod(uSrc, vUv, 0.0).rgb, 1.0) * (1.0 - hole);
}`;

/** Lets the neighbouring tone bleed smoothly into the gaps. Adds no detail. alpha: 1 = real data. */
const fillGaps = /* glsl */ `${HEAD}
void main() {
  vec3 c = vec3(0.0);
  for (int i = 10; i >= 0; i--) {
    vec4 s = textureLod(uSrc, vUv, float(i));
    c = mix(c, s.rgb / max(s.a, 1e-4), i == 10 ? 1.0 : smoothstep(0.0, 0.35, s.a));
  }
  o = vec4(sqrt(clamp(c, 0.0, 1.0)), textureLod(uSrc, vUv, 2.0).a);
}`;

const QUAD = 'in vec3 position; in vec2 uv; out vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';

/** A full-target pass whose shader compiles in the background; run() it once ready() is true. */
class Pass {
  private scene = new Scene();
  private camera = new OrthographicCamera();
  private quad: Mesh<PlaneGeometry, RawShaderMaterial>;
  private compiled = false;

  constructor(renderer: WebGLRenderer, fragmentShader: string, readonly uniforms: Record<string, IUniform>, private rt: WebGLRenderTarget) {
    this.quad = new Mesh(new PlaneGeometry(2, 2), new RawShaderMaterial({
      glslVersion: GLSL3, depthTest: false, depthWrite: false, blending: NoBlending, uniforms, vertexShader: QUAD, fragmentShader,
    }));
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
    const before = renderer.getRenderTarget();
    renderer.setRenderTarget(rt);
    renderer.compileAsync(this.scene, this.camera).then(() => { this.compiled = true; }, () => { this.compiled = true; });
    renderer.setRenderTarget(before);
  }

  get ready(): boolean { return this.compiled; }

  /** Draws strip i of n, so a heavy bake is paid for over n frames. Mipmaps follow the last strip. */
  run(renderer: WebGLRenderer, i = 0, n = 1): void {
    const { rt } = this, h = rt.height / n;
    const before = renderer.getRenderTarget(), clear = renderer.autoClear;
    renderer.autoClear = false;
    rt.scissorTest = n > 1;
    rt.scissor.set(0, Math.floor(i * h), rt.width, Math.ceil(h));
    for (const t of rt.textures) t.generateMipmaps = i === n - 1;
    renderer.setRenderTarget(rt);
    renderer.render(this.scene, this.camera);
    rt.scissorTest = false;
    renderer.autoClear = clear;
    renderer.setRenderTarget(before);
  }

  dispose(): void { this.quad.material.dispose(); this.quad.geometry.dispose(); }
}

const mapTarget = (renderer: WebGLRenderer, width: number, extra: { count?: number; type?: typeof HalfFloatType } = {}) => new WebGLRenderTarget(width, width / 2, {
  depthBuffer: false, wrapS: RepeatWrapping, magFilter: LinearFilter, minFilter: LinearMipmapLinearFilter, generateMipmaps: true,
  anisotropy: Math.min(8, renderer.capabilities.getMaxAnisotropy()), ...extra,
});

const STRIPS = 32;
/** When the last strip was drawn. Moons of one planet all bake on arrival: they take turns, one strip a frame. */
let lastStrip = 0;

/** Work spread over several frames. step() returns the finished target, or null while busy. */
export interface Bake { step(renderer: WebGLRenderer): WebGLRenderTarget | null; dispose(): void }

/** Renders an invented equirectangular surface: textures [0] gamma-2 colour, [1] east/north slopes. */
export function bakeSurface(renderer: WebGLRenderer, tint: Color, seed: Vector3, proc: SurfaceProfile['proc'], bands: boolean, width: number): Bake {
  const rt = mapTarget(renderer, width, { count: 2 });
  const pass = new Pass(renderer, fragment, {
    uTint: { value: tint }, uSeed: { value: seed }, uNoiseVol: volumes.noise, uCraterVol: volumes.crater, uCellVol: volumes.cells,
    uBands: { value: bands ? 1 : 0 }, uProc: { value: new Vector4(proc.craters, proc.contrast, proc.relief, proc.lines) },
  }, rt);
  let done = false, strip = 0;
  return {
    step(r) {
      const now = performance.now();
      if (!pass.ready || now - lastStrip < 10) return null;
      lastStrip = now;
      pass.run(r, strip, STRIPS);
      if (++strip < STRIPS) return null;
      pass.dispose();
      done = true;
      return rt;
    },
    dispose() { if (!done) { pass.dispose(); rt.dispose(); } },
  };
}

/** Replaces the flat fill in a map with its surroundings. gapAt: a uv known to lie in the fill. */
export function bakeWithoutGaps(renderer: WebGLRenderer, map: Texture, width: number, gapAt: readonly [number, number]): Bake {
  const weights = mapTarget(renderer, width, { type: HalfFloatType }), rt = mapTarget(renderer, width);
  const at = { value: new Vector2(...gapAt) };
  const find = new Pass(renderer, findGaps, { uSrc: { value: map }, uGapAt: at }, weights);
  const fill = new Pass(renderer, fillGaps, { uSrc: { value: weights.texture }, uGapAt: at }, rt);
  let stage = 0;
  const clean = () => { find.dispose(); fill.dispose(); weights.dispose(); };
  return {
    step(r) {
      if (!find.ready || !fill.ready) return null;
      if (stage++ === 0) { find.run(r); return null; }
      fill.run(r);
      clean();
      return rt;
    },
    dispose() { if (stage < 2) { clean(); rt.dispose(); } },
  };
}
