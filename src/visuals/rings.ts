import {
  ClampToEdgeWrapping, CustomBlending, DataTexture, DoubleSide, ImageBitmapLoader, LinearFilter, LinearMipmapLinearFilter, Mesh,
  OneFactor, OneMinusSrcAlphaFactor, ShaderMaterial, SRGBColorSpace, Vector2, type IUniform, type LoadingManager, type Texture,
} from 'three';
import type { BodyData } from '@/contracts/types';
import { COMMON, ECLIPSE, RING_SAMPLE } from './glsl';
import { ringGeometry } from './geometry';
import { seeded } from './profiles';

const vertex = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
varying vec3 vQ;
void main() {
  vQ = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  #include <logdepthbuf_vertex>
}
`;

/** Single scattering in a thin slab of icy boulders plus a little forward-scattering dust. */
const fragment = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
varying vec3 vQ;
uniform vec3 uCam;
uniform vec3 uSun;
uniform float uF;
uniform float uE;
uniform float uAlbedo;
uniform float uDust;
uniform float uDetail;
${COMMON}
${ECLIPSE}
${RING_SAMPLE}
void main() {
  #include <logdepthbuf_fragment>
  float r = length(vQ.xz);
  float fw = max(length(vec2(dFdx(r), dFdy(r))), 1e-7);
  vec4 tex = ringAt(r, fw);
  float tau = ringTau(tex.a);
  // Ringlets finer than the profile texture, close up only. Invented.
  float fine = 0.0;
  for (int i = 0; i < 3; i++) {
    float f = 2600.0 * pow(2.7, float(i));
    fine += (1.0 - smoothstep(0.12, 0.5, f * fw)) * noise(vec3(r * f, 3.7 * float(i), 0.5)) * 0.5;
  }
  tau *= max(0.15, 1.0 + uDetail * 0.45 * fine);
  if (tau < 1e-5) discard;

  vec3 V = normalize(uCam - vQ);
  float mu = max(abs(V.y), 0.004), mu0 = max(abs(uSun.y), 0.002);
  bool litSide = V.y * uSun.y > 0.0;
  float c = dot(V, uSun);                      // cos(phase angle)
  float phase = acos(clamp(c, -1.0, 1.0));
  float boulders = 4.4 * pow(max(0.0, 1.0 - phase / PI), 1.7) + 0.35 * exp(-phase / 0.05);
  const float G = 0.86;
  float dust = (1.0 - G * G) / pow(1.0 + G * G + 2.0 * G * c, 1.5);
  float P = uAlbedo * boulders * (1.0 - uDust) + uDust * dust;

  float s;
  if (litSide) s = mu0 / (mu + mu0) * (1.0 - exp(-tau * (1.0 / mu + 1.0 / mu0)));
  else {
    float d = mu - mu0;
    s = abs(d) < 1e-3 ? tau / mu * exp(-tau / mu) : mu0 / d * (exp(-tau / mu) - exp(-tau / mu0));
  }
  // Higher orders: leaks some light through to the dark face.
  float many = 0.12 * uAlbedo * mu0 * (1.0 - exp(-tau / mu)) * exp(litSide ? 0.0 : -0.9 * tau) * 2.0;

  // The planet's shadow, with the Sun's true half-degree-or-less penumbra.
  vec3 ps = vec3(vQ.x, vQ.y / uF, vQ.z), ds = normalize(vec3(uSun.x, uSun.y / uF, uSun.z));
  float b = dot(ps, ds);
  float miss = length(ps - b * ds);
  float w = uSunAng * abs(b) + fwidth(miss);
  float sunlit = b < 0.0 ? smoothstep(1.0 - w, 1.0 + w, miss) : 1.0;

  // Seen from the dark side a camera would expose longer; without this the rings read as missing.
  float expose = litSide ? 1.0 : 1.6;
  vec3 col = uE * expose * tex.rgb * (P * 0.25 * s + many) * sunlit * eclipse(vQ, uSun);
  gl_FragColor = vec4(max(col, 0.0), 1.0 - exp(-tau / mu));
}
`;

type Band = [inner: number, outer: number, tau: number, rgb: [number, number, number], ripple?: number];
const ICE: [number, number, number] = [0.93, 0.84, 0.70];
const DIM: [number, number, number] = [0.62, 0.57, 0.51];
const SOOT: [number, number, number] = [0.5, 0.5, 0.5];

/**
 * Radii and normal optical depths: NSSDCA ring fact sheets (Saturn, Uranus, Neptune). Those give one
 * range per ring; the variation inside a ring here is seeded noise within that range.
 */
const BANDS: Record<string, Band[]> = {
  saturn: [
    [66900, 74510, 0.00002, DIM], [74658, 84000, 0.07, DIM, 0.6], [84000, 91975, 0.13, DIM, 0.7],
    [91975, 99000, 0.95, ICE, 0.4], [99000, 104500, 1.6, ICE, 0.6], [104500, 110000, 2.4, ICE, 0.3], [110000, 117507, 1.9, ICE, 0.45],
    [117930, 122340, 0.09, DIM, 0.5], [122340, 126500, 0.8, ICE, 0.25], [126500, 133410, 0.5, ICE, 0.15],
    [133735, 136487, 0.55, ICE, 0.15], [136522, 136780, 0.55, ICE, 0.1], [139776, 139876, 0.1, DIM],
  ],
  uranus: [
    [41836, 41838, 0.3, SOOT], [42233, 42235, 0.5, SOOT], [42570, 42572, 0.3, SOOT], [44714, 44722, 0.4, SOOT],
    [45657, 45665, 0.3, SOOT], [47175, 47177, 0.4, SOOT], [47626, 47629, 0.3, SOOT], [48298, 48303, 0.5, SOOT],
    [50023, 50025, 0.1, SOOT], [51120, 51178, 1.2, SOOT],
  ],
  neptune: [
    [40900, 42900, 0.0001, SOOT], [53150, 53250, 0.01, SOOT], [53250, 57200, 0.0001, SOOT],
    [57150, 57250, 0.005, SOOT], [62925, 62940, 0.03, SOOT],
  ],
};

/**
 * body.rings gives the main system. It is widened just enough to hold the full width of the edge
 * rings and Saturn's narrow F ring (Saturn's D ring, tau ~1e-5, would never show).
 */
export function ringExtent(body: BodyData): [number, number] {
  const { innerKm, outerKm } = body.rings!;
  const shown = (BANDS[body.id] ?? []).filter((b) => b[2] >= 0.0001);
  return [Math.min(innerKm, ...shown.map((b) => b[0] - 4)), Math.max(outerKm, ...shown.map((b) => b[1] + 4))];
}

/** 1-D profile from the published radii. Averages exactly over each texel, so 2 km rings survive. */
export function ringProfile(body: BodyData, [innerKm, outerKm]: readonly [number, number]): DataTexture {
  const N = 4096, data = new Uint8Array(N * 4), step = (outerKm - innerKm) / N;
  const rnd = seeded(body.id + 'rings');
  const noise = Array.from({ length: 4096 }, () => rnd() * 2 - 1);
  const n1 = (x: number) => { const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f); return noise[i & 4095] * (1 - u) + noise[(i + 1) & 4095] * u; };
  const bands = BANDS[body.id] ?? [[innerKm, outerKm, 0.4, DIM, 0.4] as Band];
  for (let i = 0; i < N; i++) {
    const r0 = innerKm + i * step, r1 = r0 + step;
    let cover = 0, R = 0, G = 0, B = 0;
    for (const [a, b, t, rgb, ripple = 0] of bands) {
      const part = Math.max(0, Math.min(b, r1) - Math.max(a, r0)) / step;
      if (part <= 0) continue;
      const r = r0;
      const wob = 0.5 * n1(r / 900) + 0.35 * n1(r / 230) + 0.3 * n1(r / 70);
      const tau = Math.max(t * 0.05, t * (1 + ripple * 1.5 * wob));
      const al = 1 - Math.exp(-tau);
      const shade = 1 + 0.10 * n1(r / 500) + 0.05 * n1(r / 90);
      cover += part * al; R += part * al * rgb[0] * shade; G += part * al * rgb[1] * shade; B += part * al * rgb[2] * shade;
    }
    const k = cover > 0 ? 1 / cover : 0;
    data[i * 4] = Math.min(255, 255 * R * k); data[i * 4 + 1] = Math.min(255, 255 * G * k); data[i * 4 + 2] = Math.min(255, 255 * B * k);
    data[i * 4 + 3] = Math.min(255, Math.round(255 * cover));
  }
  // Colour bleeds into gaps so filtering does not darken edges.
  for (let pass = 0; pass < 2; pass++) for (let j = 1; j < N; j++) {
    const i = pass ? N - 1 - j : j, from = pass ? i + 1 : i - 1;
    if (data[i * 4 + 3] === 0 && data[i * 4] === 0) for (let c = 0; c < 3; c++) data[i * 4 + c] = data[from * 4 + c];
  }
  return ringTexture(data, N);
}

function ringTexture(data: Uint8Array<ArrayBuffer>, N: number): DataTexture {
  const t = new DataTexture(data, N, 1);
  t.wrapS = t.wrapT = ClampToEdgeWrapping;
  t.minFilter = LinearMipmapLinearFilter; t.magFilter = LinearFilter;
  t.generateMipmaps = true;
  t.colorSpace = SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

/**
 * Radii covered by /textures/saturn_ring.png, from a straight-line fit of its C, B and A ring edges
 * and the Encke gap to the NSSDCA radii (every edge falls within ~100 km).
 */
const SCAN_KM = [69553, 140925] as const;

/**
 * Swaps the invented ringlet pattern for the real one. The image's opacity is turned back into an
 * optical depth and halved, which puts each ring inside its published range (NSSDCA).
 */
export function loadRingScan(url: string, [innerKm, outerKm]: readonly [number, number], manager: LoadingManager, done: (t: DataTexture) => void): void {
  const loader = new ImageBitmapLoader(manager);
  loader.setOptions({ premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  loader.load(url, (bitmap) => {
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width; canvas.height = 1;
    const g = canvas.getContext('2d', { willReadFrequently: true });
    if (!g) return;
    g.drawImage(bitmap, 0, 0);
    const src = g.getImageData(0, 0, bitmap.width, 1).data, W = bitmap.width;
    bitmap.close();
    const N = 4096, data = new Uint8Array(N * 4);
    for (let i = 0; i < N; i++) {
      const km = innerKm + (i + 0.5) / N * (outerKm - innerKm);
      const j = Math.min(W - 1, Math.max(0, Math.round((km - SCAN_KM[0]) / (SCAN_KM[1] - SCAN_KM[0]) * W - 0.5))) * 4;
      const al = src[j + 3] / 255;
      const tau = al < 0.04 ? 0 : -0.5 * Math.log(1 - Math.min(al, 0.99));
      // Brightness per unit opacity separates bright A/B ice from the darker C ring and Cassini Division.
      const lum = al > 0.04 ? (src[j] * 0.4 + src[j + 1] * 0.45 + src[j + 2] * 0.15) / al / 132 : 0.8;
      const icy = Math.min(1, Math.max(0, (al - 0.4) / 0.4)), k = Math.min(1.12, Math.max(0.8, lum));
      for (let c = 0; c < 3; c++) data[i * 4 + c] = Math.min(255, 255 * k * (DIM[c] + (ICE[c] - DIM[c]) * icy));
      data[i * 4 + 3] = Math.round(255 * (1 - Math.exp(-tau)));
    }
    done(ringTexture(data, N));
  }, undefined, () => { /* keep the profile built from published radii */ });
}

export function createRings(body: BodyData, shared: Record<string, IUniform>, map: IUniform<Texture>, radii: IUniform<Vector2>): Mesh {
  const icy = body.id === 'saturn';
  const material = new ShaderMaterial({
    vertexShader: vertex, fragmentShader: fragment,
    uniforms: {
      uCam: shared.uCam, uSun: shared.uSun, uF: shared.uF, uE: shared.uE,
      uOcc: shared.uOcc, uSunAng: shared.uSunAng, uUmbraGlow: shared.uUmbraGlow,
      uNoiseVol: shared.uNoiseVol, uCraterVol: shared.uCraterVol, uCellVol: shared.uCellVol, uRingMap: map, uRingR: radii,
      // Above 1 for ice: stands in for light bounced between particles, set so B matches the globe.
      // Uranus's and Neptune's rings are coal-dark (albedo ~0.015-0.018); lifted ~7x to be just visible.
      uAlbedo: { value: icy ? 1.15 : 0.12 }, uDust: { value: icy ? 0.015 : 0.004 }, uDetail: { value: icy ? 1 : 0 },
    },
    side: DoubleSide, transparent: true, depthWrite: false,
    blending: CustomBlending, blendSrc: OneFactor, blendDst: OneMinusSrcAlphaFactor,
  });
  const mesh = new Mesh(ringGeometry(radii.value.x, radii.value.y), material);
  mesh.renderOrder = 3;
  return mesh;
}
