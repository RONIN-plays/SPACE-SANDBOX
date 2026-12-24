import {
  HalfFloatType, LinearFilter, Mesh, NoToneMapping, OrthographicCamera, PlaneGeometry, Scene, ShaderMaterial,
  SRGBColorSpace, Vector2, WebGLRenderTarget, WebGLRenderer, AdditiveBlending, NoBlending, type Camera, type Texture,
} from 'three';
import type { Quality } from '@/contracts/types';

const VERT = /* glsl */`varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const PREFILTER = /* glsl */`
varying vec2 vUv; uniform sampler2D tMap; uniform vec2 uTexel; uniform float uThreshold;
vec3 tap(vec2 o, out float w){
  vec3 c = clamp(texture2D(tMap, vUv + o * uTexel).rgb, 0.0, 400.0);
  float l = max(c.r, max(c.g, c.b));
  float knee = uThreshold * 0.35;
  float s = clamp(l - uThreshold + knee, 0.0, 2.0 * knee); s = s * s / (4.0 * knee + 1e-4);
  c *= max(s, l - uThreshold) / max(l, 1e-4);
  w = 1.0 / (1.0 + max(c.r, max(c.g, c.b))); // weighted so single hot pixels do not flicker
  return c * w;
}
void main(){
  float a,b,c,d;
  vec3 s = tap(vec2(-1.,-1.), a) + tap(vec2(1.,-1.), b) + tap(vec2(-1.,1.), c) + tap(vec2(1.,1.), d);
  gl_FragColor = vec4(s / (a + b + c + d), 1.0);
}`;

const DOWN = /* glsl */`
varying vec2 vUv; uniform sampler2D tMap; uniform vec2 uTexel;
void main(){
  vec2 h = uTexel;
  vec3 s = texture2D(tMap, vUv).rgb * 4.0;
  s += texture2D(tMap, vUv - h).rgb + texture2D(tMap, vUv + h).rgb;
  s += texture2D(tMap, vUv + vec2(h.x, -h.y)).rgb + texture2D(tMap, vUv + vec2(-h.x, h.y)).rgb;
  gl_FragColor = vec4(s / 8.0, 1.0);
}`;

const UP = /* glsl */`
varying vec2 vUv; uniform sampler2D tMap; uniform vec2 uTexel; uniform float uGain;
void main(){
  vec2 h = uTexel;
  vec3 s = texture2D(tMap, vUv + vec2(-h.x*2.0, 0.0)).rgb + texture2D(tMap, vUv + vec2(h.x*2.0, 0.0)).rgb
         + texture2D(tMap, vUv + vec2(0.0, h.y*2.0)).rgb + texture2D(tMap, vUv + vec2(0.0, -h.y*2.0)).rgb;
  s += 2.0 * (texture2D(tMap, vUv + h).rgb + texture2D(tMap, vUv - h).rgb
     + texture2D(tMap, vUv + vec2(h.x, -h.y)).rgb + texture2D(tMap, vUv + vec2(-h.x, h.y)).rgb);
  gl_FragColor = vec4(s / 12.0 * uGain, 1.0);
}`;

const COMPOSITE = /* glsl */`
#include <tonemapping_pars_fragment>
varying vec2 vUv; uniform sampler2D tMap; uniform sampler2D tBloom; uniform float uBloom; uniform float uFade;
float hash(vec2 p){ vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
void main(){
  vec3 c = clamp(texture2D(tMap, vUv).rgb, 0.0, 6.0e4);
  if (uBloom > 0.0) c += texture2D(tBloom, vUv).rgb * uBloom;
  c = ACESFilmicToneMapping(c);
  c = mix(c * 12.92, 1.055 * pow(max(c, 0.0031308), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
  c *= uFade;
  // Triangular dither: keeps the long faint gradients (glare, atmospheres) free of banding.
  c += (hash(gl_FragCoord.xy) + hash(gl_FragCoord.xy + 17.3) - 1.0) / 255.0 * step(1e-4, c);
  gl_FragColor = vec4(c, 1.0);
}`;

const LEVELS = 6;

/** Scene (MSAA, half float) -> optional bloom -> tone map + sRGB to the canvas. */
export class Pipeline {
  private scene: WebGLRenderTarget;
  private bloom: WebGLRenderTarget[] = [];
  private quadScene = new Scene();
  private quad: Mesh;
  private ortho = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private prefilter = mat(PREFILTER, { tMap: { value: null }, uTexel: { value: new Vector2() }, uThreshold: { value: 1.35 } });
  private down = mat(DOWN, { tMap: { value: null }, uTexel: { value: new Vector2() } });
  private up = mat(UP, { tMap: { value: null }, uTexel: { value: new Vector2() }, uGain: { value: 1 } });
  private composite = mat(COMPOSITE, {
    tMap: { value: null }, tBloom: { value: null }, uBloom: { value: 0 }, uFade: { value: 0 }, toneMappingExposure: { value: 1 },
  });
  private quality: Quality = 'medium';
  private w = 0; private h = 0;

  constructor(private renderer: WebGLRenderer) {
    renderer.toneMapping = NoToneMapping; // done in the composite pass
    renderer.outputColorSpace = SRGBColorSpace;
    renderer.autoClear = false;
    renderer.info.autoReset = false;
    this.up.blending = AdditiveBlending;
    this.up.transparent = true;
    this.scene = new WebGLRenderTarget(1, 1, { type: HalfFloatType, samples: 4, depthBuffer: true, stencilBuffer: false,
      resolveDepthBuffer: false, // nothing reads depth afterwards; resolving it cost 11 ms a frame on Iris Xe
    });
    this.quad = new Mesh(new PlaneGeometry(2, 2), this.prefilter);
    this.quad.frustumCulled = false;
    this.quadScene.add(this.quad);
  }

  get target() { return this.scene; }
  set fade(v: number) { this.composite.uniforms.uFade.value = v; }

  configure(quality: Quality, w: number, h: number) {
    if (quality === this.quality && w === this.w && h === this.h && this.bloom.length + (quality === 'low' ? 1 : 0) > 0) return;
    this.quality = quality; this.w = w; this.h = h;
    this.scene.dispose();
    this.scene.setSize(w, h);
    for (const t of this.bloom) t.dispose();
    this.bloom.length = 0;
    if (quality === 'low') return;
    // Bloom starts at half resolution (high also keeps one more, wider level).
    let bw = w; let bh = h;
    for (let i = 0; i < (quality === 'high' ? LEVELS : LEVELS - 1); i++) {
      bw = Math.max(2, bw >> 1); bh = Math.max(2, bh >> 1);
      this.bloom.push(new WebGLRenderTarget(bw, bh, {
        type: HalfFloatType, depthBuffer: false, minFilter: LinearFilter, magFilter: LinearFilter, generateMipmaps: false,
      }));
    }
  }

  render(sky: Scene, main: Scene, camera: Camera) {
    const r = this.renderer;
    r.info.reset();
    r.setRenderTarget(this.scene);
    r.clear(true, true, false);
    r.render(sky, camera); // separate pass: always behind, whatever its depth flags
    r.render(main, camera);

    const b = this.bloom;
    if (b.length) {
      this.pass(this.prefilter, this.scene.texture, this.w, this.h, b[0], true);
      for (let i = 1; i < b.length; i++) this.pass(this.down, b[i - 1].texture, b[i - 1].width, b[i - 1].height, b[i], true);
      this.up.uniforms.uGain.value = 0.85;
      for (let i = b.length - 1; i > 0; i--) this.pass(this.up, b[i].texture, b[i].width * 2, b[i].height * 2, b[i - 1], false);
    }
    const u = this.composite.uniforms;
    u.tBloom.value = b.length ? b[0].texture : null;
    u.uBloom.value = b.length ? 0.16 : 0;
    this.pass(this.composite, this.scene.texture, this.w, this.h, null, true);
  }

  private pass(m: ShaderMaterial, src: Texture, sw: number, sh: number, dst: WebGLRenderTarget | null, clear: boolean) {
    m.uniforms.tMap.value = src;
    m.uniforms.uTexel?.value.set(1 / sw, 1 / sh);
    this.quad.material = m;
    this.renderer.setRenderTarget(dst);
    if (clear) this.renderer.clear(true, false, false);
    this.renderer.render(this.quadScene, this.ortho);
  }

  dispose() {
    this.scene.dispose();
    for (const t of this.bloom) t.dispose();
    this.quad.geometry.dispose();
    for (const m of [this.prefilter, this.down, this.up, this.composite]) m.dispose();
  }
}

function mat(fragmentShader: string, uniforms: ShaderMaterial['uniforms']) {
  return new ShaderMaterial({
    vertexShader: VERT, fragmentShader, uniforms, depthTest: false, depthWrite: false, blending: NoBlending, toneMapped: false,
  });
}
