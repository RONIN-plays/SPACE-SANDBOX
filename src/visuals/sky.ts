import {
  AdditiveBlending, BackSide, BoxGeometry, BufferAttribute, BufferGeometry, FileLoader, Group, ImageBitmapLoader,
  LinearFilter, LinearMipmapLinearFilter, Matrix3, Mesh, Points, RepeatWrapping, ShaderMaterial, SRGBColorSpace,
  Texture, type LoadingManager,
} from 'three';
import type { SkyVisual } from '@/contracts/types';
import { BLACK } from './textures';

interface SkyFrame { frame: 'equatorial' | 'galactic'; raIncreasesLeft: boolean; centerLonDeg: number }

/** Render axes -> J2000 ecliptic -> equatorial (obliquity 84381.406", IAU 2006) -> galactic (IAU 1958). */
function frameMatrix(frame: SkyFrame['frame']): Matrix3 {
  const e = (84381.406 / 3600) * Math.PI / 180, c = Math.cos(e), s = Math.sin(e);
  const m = new Matrix3().set(1, 0, 0, 0, 0, -1, 0, 1, 0);
  m.premultiply(new Matrix3().set(1, 0, 0, 0, c, -s, 0, s, c));
  if (frame === 'galactic') {
    m.premultiply(new Matrix3().set(
      -0.0548755604, -0.8734370902, -0.4838350155,
      0.4941094279, -0.4448296300, 0.7469822445,
      -0.8676661490, -0.1980763734, 0.4559837762,
    ));
  }
  return m;
}

// Both layers sit at infinity: only the camera's rotation matters, and depth is neither read nor written.
const projectAtInfinity = /* glsl */ `
  vec3 view = mat3(viewMatrix) * mat3(modelMatrix) * dir;
  gl_Position = projectionMatrix * vec4(view, 1.0);
  #include <logdepthbuf_vertex>
  gl_Position.z = 0.0;
`;

const milkyVertex = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
varying vec3 vDir;
void main() {
  vec3 dir = position;
  vDir = dir;
  ${projectAtInfinity}
}
`;
const milkyFragment = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
varying vec3 vDir;
uniform sampler2D uMap;
uniform mat3 uFrame;
uniform float uCentre;
uniform float uFlip;
uniform float uLevel;
void main() {
  #include <logdepthbuf_fragment>
  vec3 d = uFrame * normalize(vDir);
  vec2 uv = vec2(0.5 + uFlip * (atan(d.y, d.x) - uCentre) / PI2, asin(clamp(d.z, -1.0, 1.0)) / PI + 0.5);
  vec2 dx = dFdx(uv), dy = dFdy(uv);
  dx.x -= floor(dx.x + 0.5); dy.x -= floor(dy.x + 0.5);
  vec3 c = textureGrad(uMap, uv, dx, dy).rgb;
  // Crush the plate's sky background and most of its colour: deep black, a faint silver band.
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(l), c, 0.65) * smoothstep(0.0, 0.06, l);
  gl_FragColor = vec4(c * uLevel, 1.0);
}
`;

const starVertex = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
attribute vec2 star;       // V magnitude, B-V
uniform float uPixelRatio;
varying vec3 vColor;
varying float vRadius;
/** B-V -> temperature (Ballesteros 2012) -> approximate blackbody chromaticity. */
vec3 tint(float bv) {
  bv = clamp(bv, -0.4, 2.0);
  float T = 4600.0 * (1.0 / (0.92 * bv + 1.7) + 1.0 / (0.92 * bv + 0.62)) / 100.0;
  vec3 c;
  c.r = T <= 66.0 ? 1.0 : 1.2929 * pow(T - 60.0, -0.1332);
  c.g = T <= 66.0 ? 0.3901 * log(T) - 0.6318 : 1.1299 * pow(T - 60.0, -0.0755);
  c.b = T >= 66.0 ? 1.0 : 0.5432 * log(max(T - 10.0, 1.0)) - 1.1963;
  c = pow(clamp(c, 0.0, 1.0), vec3(2.2));
  return mix(vec3(dot(c, vec3(0.3333))), c, 0.8);
}
void main() {
  vec3 dir = position;
  ${projectAtInfinity}
  // Real flux spans ~1000:1 here; compressed so faint stars survive an 8-bit display.
  float flux = pow(10.0, -0.4 * (star.x - 3.0) * 0.72);
  float peak = 0.42 * flux;
  // Past the clipping point extra light widens the disc instead, as on film.
  float grow = sqrt(max(1.0, peak / 1.3));
  vRadius = max(0.62 * uPixelRatio, 0.62) * min(grow, 2.4);
  vColor = tint(star.y) * min(peak, 1.3 * grow);
  gl_PointSize = ceil(vRadius * 5.0) + 1.0;
  if (peak < 0.006) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}
`;
const starFragment = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
varying vec3 vColor;
varying float vRadius;
void main() {
  #include <logdepthbuf_fragment>
  vec2 d = (gl_PointCoord - 0.5) * (ceil(vRadius * 5.0) + 1.0);
  float a = exp(-0.5 * dot(d, d) / (vRadius * vRadius));
  gl_FragColor = vec4(vColor * max(0.0, a - 0.02), 1.0);
}
`;

/**
 * `transparent: false` with additive blending puts both layers in the opaque queue, where a very low
 * renderOrder draws them before every body. In the transparent queue they would paint over planets.
 */
const LAYER = { transparent: false, depthTest: false, depthWrite: false, blending: AdditiveBlending } as const;

export function createSky(manager: LoadingManager): SkyVisual {
  const object = new Group();
  object.name = 'sky';
  let dead = false;

  const milky = {
    uMap: { value: BLACK as Texture }, uFrame: { value: frameMatrix('galactic') },
    uCentre: { value: 0 }, uFlip: { value: -1 }, uLevel: { value: 0.045 },
  };
  const band = new Mesh(new BoxGeometry(2, 2, 2), new ShaderMaterial({
    ...LAYER, vertexShader: milkyVertex, fragmentShader: milkyFragment, uniforms: milky, side: BackSide,
  }));
  band.frustumCulled = false;
  band.renderOrder = -1001;
  band.visible = false;
  object.add(band);

  let frameKnown = false, mapReady = false;
  const showBand = () => { band.visible = frameKnown && mapReady; };
  new FileLoader(manager).setResponseType('json').load('/data/sky.json', (raw) => {
    const j = raw as unknown as SkyFrame | null;
    if (dead || !j || typeof j.centerLonDeg !== 'number') return;
    milky.uFrame.value = frameMatrix(j.frame);
    milky.uCentre.value = j.centerLonDeg * Math.PI / 180;
    milky.uFlip.value = j.raIncreasesLeft ? -1 : 1;
    frameKnown = true;
    showBand();
  }, undefined, () => { /* without its frame the panorama cannot be oriented: leave it off */ });

  const images = new ImageBitmapLoader(manager);
  images.setOptions({ imageOrientation: 'flipY', premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  images.load('/textures/milkyway.jpg', (bitmap) => {
    if (dead) { bitmap.close(); return; }
    const t = new Texture(bitmap as unknown as HTMLImageElement);
    t.flipY = false;
    t.colorSpace = SRGBColorSpace;
    t.wrapS = RepeatWrapping;
    t.minFilter = LinearMipmapLinearFilter; t.magFilter = LinearFilter;
    t.anisotropy = 4;
    t.needsUpdate = true;
    t.onUpdate = () => { bitmap.close(); t.onUpdate = null; };
    milky.uMap.value = t;
    mapReady = true;
    showBand();
  }, undefined, () => { /* stars alone */ });

  const starMaterial = new ShaderMaterial({
    ...LAYER, vertexShader: starVertex, fragmentShader: starFragment, uniforms: { uPixelRatio: { value: 1 } },
  });
  const starGeometry = new BufferGeometry();
  new FileLoader(manager).setResponseType('arraybuffer').load('/data/stars.bin', (raw) => {
    const buf = raw as ArrayBuffer;
    const n = Math.floor(buf.byteLength / 20);
    // Dev servers answer missing files with index.html; a real first record is a unit vector.
    if (dead || n === 0) return;
    const v = new DataView(buf);
    const at = (i: number) => v.getFloat32(i * 4, true);
    if (!(Math.abs(Math.hypot(at(0), at(1), at(2)) - 1) < 0.01)) return;
    const pos = new Float32Array(n * 3), star = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      for (let c = 0; c < 3; c++) pos[i * 3 + c] = at(i * 5 + c);
      const mag = at(i * 5 + 3), bv = at(i * 5 + 4);
      star[i * 2] = Number.isFinite(mag) ? mag : 99;
      star[i * 2 + 1] = Number.isFinite(bv) ? bv : 0.6;
    }
    starGeometry.setAttribute('position', new BufferAttribute(pos, 3));
    starGeometry.setAttribute('star', new BufferAttribute(star, 2));
    const points = new Points(starGeometry, starMaterial);
    points.frustumCulled = false;
    points.renderOrder = -1000;
    object.add(points);
  }, undefined, () => { /* black sky */ });

  return {
    object,
    update(_time, pixelRatio) { starMaterial.uniforms.uPixelRatio.value = pixelRatio; },
    dispose() {
      dead = true;
      if (milky.uMap.value !== BLACK) milky.uMap.value.dispose();
      band.geometry.dispose();
      band.material.dispose();
      starGeometry.dispose();
      starMaterial.dispose();
      object.clear();
    },
  };
}
