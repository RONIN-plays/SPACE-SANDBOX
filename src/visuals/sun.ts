import { AdditiveBlending, BackSide, Group, Mesh, Quaternion, ShaderMaterial, Vector3, Vector4, type BufferGeometry } from 'three';
import type { BodyData, BodyVisual, Quality } from '@/contracts/types';
import { COMMON } from './glsl';
import { releaseGeometry, retainGeometry, sphereFor } from './geometry';
import { seeded } from './profiles';
import { programReady } from './ready';
import { shellVertex } from './surface.glsl';
import { ensureVolumes, volumes } from './volumes';

const SPOTS = 24;
const CORONA_RADII = 7;

const vertex = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
varying vec3 vP;
void main() {
  vP = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  #include <logdepthbuf_vertex>
}
`;

const photosphere = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
varying vec3 vP;
uniform vec3 uCam;
uniform float uTime;
uniform float uExposure;
uniform int uCells;
#define SPOTS ${SPOTS}
uniform vec4 uSpots[SPOTS];
${COMMON}

void main() {
  #include <logdepthbuf_fragment>
  vec3 p = normalize(vP);
  float mu = max(dot(p, normalize(uCam - p)), 0.0);
  float fw = max(length(dFdx(p)), length(dFdy(p)));

  vec4 big = noised(p * 9.0 + uTime * 0.002);
  vec4 mid = noised(p * 60.0 + big.yzw * 0.3 + uTime * 0.006);
  vec3 warp = mid.yzw * 0.10;
  // Sliding the sampling radius through the 3-D pattern makes cells form and dissolve in place.
  float slide = abs(mod(uTime, 800.0) - 400.0);

  // Granules: ~1400 km convection cells, the Sun's real grain size.
  float gran = 0.0;
  const float FG = 520.0;
  float wg = 1.0 - smoothstep(0.2, 0.7, FG * fw);
  if (wg > 0.0) {
    vec3 gp = ROT * p * (FG + slide * 0.10);
    vec4 fine = noised(gp * 1.9);
    vec2 d = cells(gp + warp * 6.0 + fine.yzw * 0.07);
    // Hot centres domed towards dark, soft-edged lanes of sinking gas; no two granules alike.
    gran = 0.62 * (smoothstep(-0.05, 0.62, d.y) - 0.55) - 0.35 * (d.x - 0.40);
    gran += 0.16 * noise(gp * 0.8 + 7.0) + 0.09 * noise(gp * 4.3) + 0.12 * mid.x;
    gran *= 0.8 * wg;
  }
  // Coarser mottling so the disc is not blank from afar (contrast raised over white light).
  float net = 0.0;
  if (uCells > 1) {
    vec2 d = cells(ROT * p * (95.0 + slide * 0.02) + warp * 4.0);
    net = (smoothstep(0.0, 0.45, d.y) - 0.6) * (1.0 - smoothstep(0.15, 0.6, 95.0 * fw));
  }
  float mott = 0.05 * mid.x + 0.045 * big.x + 0.06 * net;

  // Sunspots: dark umbra, streaked penumbra, bright faculae around them towards the limb.
  float d = 1e3;
  vec4 s = vec4(1.0);
  for (int i = 0; i < SPOTS; i++) {
    float e = length(p - uSpots[i].xyz) / uSpots[i].w;
    if (e < d) { d = e; s = uSpots[i]; }
  }
  float umbra = 0.0, pen = 0.0, fac = 0.0;
  if (d < 5.0) {
    vec3 dir = (p - s.xyz) / max(d * s.w, 1e-6);
    float edge = d * (1.0 + 0.22 * noise(dir * 2.5 + s.xyz * 40.0) + 0.12 * noise(p * 1.6 / s.w));
    float streak = noise(dir * 15.0 + s.yzx * 70.0 + d * 0.6);
    streak = 0.65 * streak + 0.35 * noise(dir * 41.0 + d);
    umbra = 1.0 - smoothstep(0.32, 0.50, edge + 0.025 * streak);
    pen = (1.0 - smoothstep(0.88, 1.02, edge + 0.08 * streak)) * (0.75 + 0.45 * streak);
    fac = exp(-sq((d - 1.8) / 1.1)) * smoothstep(0.0, 0.7, noise(p * 2.1 / s.w) + 0.35);
  }

  float spot = 1.0 - pen * 0.40;
  spot = mix(spot, 0.10, umbra);
  float I = (1.0 + (gran + mott) * (1.0 - 0.85 * pen)) * spot;
  I += 0.16 * fac * (1.0 - mu) * (1.0 - pen);

  // Limb darkening, stronger in blue (power law, Hestroffer & Magnan 1998 style exponents).
  vec3 limb = pow(vec3(max(mu, 0.012)), vec3(0.42, 0.56, 0.78));
  vec3 col = vec3(1.0, 0.94, 0.84) * limb;
  // Cooler plasma is redder.
  col *= pow(vec3(max(I, 0.02)), vec3(1.2, 1.42, 1.75));
  gl_FragColor = vec4(col * uExposure, 1.0);
}
`;

/** Corona and prominences: drawn on the inside of a large shell, by impact parameter. */
const corona = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
varying vec3 vP;
uniform vec3 uCam;
uniform float uTime;
uniform float uGlow;
${COMMON}
void main() {
  #include <logdepthbuf_fragment>
  vec3 rd = normalize(vP - uCam);
  float along = -dot(uCam, rd);
  vec3 pm = uCam + rd * along;
  // Looking away from the Sun there is no closest approach ahead.
  if (along < 0.0) { pm = uCam; }
  float b = length(pm);
  vec3 d = pm / b;
  float h = max(b - 1.0, 0.0);

  // Streamers: long rays near the equator, short plumes at the poles.
  float ray = fbm(vec3(d.x * 2.4, d.y * 3.5, d.z * 2.4) + vec3(0.0, uTime * 0.002, 0.3 * log(b)), 4);
  float hair = noise(d * 26.0 + vec3(0.6 * log(b)));
  float reach = mix(3.6, 2.2, smoothstep(0.0, 0.9, 1.0 - abs(d.y))) - 1.5 * ray;
  float k = pow(b, -2.4 * reach) * (1.0 + 0.9 * ray + 0.10 * hair);
  float edge = 1.0 - smoothstep(0.55, 1.0, b / ${CORONA_RADII.toFixed(1)});
  vec3 col = vec3(1.0, 0.965, 0.92) * max(k, 0.0) * 0.13 * edge;

  // Chromosphere (2000 km) and prominences (up to ~60 000 km), in H-alpha pink.
  vec3 ha = vec3(1.0, 0.20, 0.13);
  col += ha * 0.35 * exp(-h / 0.0028);
  if (h < 0.12) {
    float where = smoothstep(0.42, 0.72, noise(d * 5.0 + 3.1) + 0.25 * noise(d * 13.0));
    float t = uTime * 0.01;
    vec3 q = d * (34.0) + vec3(0.0, 0.0, t);
    vec4 n = noised(q + d * h * 160.0);
    float arch = 0.045 * where * (0.75 + 0.5 * n.x);
    float strands = 1.0 - abs(noise(d * 95.0 + n.yzw * 0.5 + d * h * 420.0 + t));
    float body = exp(-sq((h - arch * 0.75) / (0.004 + 0.18 * arch))) + 0.5 * exp(-h / (0.35 * arch + 1e-4));
    col += ha * where * body * strands * strands * 1.1;
  }
  gl_FragColor = vec4(col * uGlow, 1.0);
}
`;

const inverse = new Quaternion();

export function createSun(body: BodyData, initialQuality: Quality): BodyVisual {
  const a = body.equatorialRadiusKm, f = body.polarRadiusKm / a;
  const object = new Group();
  object.name = body.id;
  object.userData.procedural = true; // granules, spots and prominences are generated, not observed
  let quality = initialQuality;

  // Spot pairs in the two activity belts, 8-32 deg from the equator.
  const rnd = seeded(body.id);
  const spots: Vector4[] = [];
  while (spots.length < SPOTS) {
    const lat = (rnd() < 0.5 ? -1 : 1) * (8 + 24 * rnd()) * Math.PI / 180, lon = rnd() * 2 * Math.PI;
    const size = 0.011 + 0.032 * rnd() ** 2;
    for (let i = 0; i < 2 && spots.length < SPOTS; i++) {
      const L = lon + i * (size * 2.4 + 0.02), B = lat + i * 0.012;
      spots.push(new Vector4(Math.cos(B) * Math.cos(L), Math.sin(B), -Math.cos(B) * Math.sin(L), size * (i ? 0.62 : 1)));
    }
  }

  const shared = { uCam: { value: new Vector3(0, 0, 10) }, uTime: { value: 0 }, uNoiseVol: volumes.noise, uCraterVol: volumes.crater, uCellVol: volumes.cells };
  const uniforms = { ...shared, uExposure: { value: 10 }, uCells: { value: quality === 'low' ? 1 : 2 }, uSpots: { value: spots } };
  const disc = new Mesh<BufferGeometry, ShaderMaterial>(sphereFor(1, quality), new ShaderMaterial({ vertexShader: vertex, fragmentShader: photosphere, uniforms }));
  disc.scale.set(a, a * f, a);
  const glow = { ...shared, uGlow: { value: 1 }, uShell: { value: CORONA_RADII } };
  const halo = new Mesh<BufferGeometry, ShaderMaterial>(sphereFor(150, 'high'), new ShaderMaterial({
    vertexShader: shellVertex, fragmentShader: corona, uniforms: glow,
    side: BackSide, transparent: true, depthWrite: false, blending: AdditiveBlending,
  }));
  halo.scale.setScalar(a * CORONA_RADII);
  halo.renderOrder = 1;
  object.add(disc, halo);
  retainGeometry();

  return {
    object,
    update(ctx) {
      ensureVolumes(ctx.renderer);
      const px = ctx.screenRadiusPx;
      disc.visible = px > 0.3 && programReady(ctx.renderer, disc.material);
      halo.visible = px > 2 && programReady(ctx.renderer, halo.material);
      if (px <= 0.3) return;
      inverse.copy(object.quaternion).invert();
      shared.uCam.value.copy(ctx.cameraPosition).applyQuaternion(inverse).divideScalar(a);
      shared.uTime.value = ctx.time % 36000;
      // Exposure: from afar the disc burns out as a camera would record it; close in it is stopped
      // down, like looking through a solar filter, so granulation and spots can be seen.
      const d = Math.max(1, shared.uCam.value.length());
      const k = Math.min(1, Math.max(0, Math.log(d / 4) / Math.log(60 / 4)));
      uniforms.uExposure.value = (0.66 + 0.34 * Math.min(1, (d - 1) / 1.5)) * Math.pow(15, k);
      glow.uGlow.value = (0.3 + 0.7 * Math.min(1, (d - 1) / 1.5)) * (1 + 1.5 * k);
      const g = sphereFor(px, quality);
      if (disc.geometry !== g) disc.geometry = g;
    },
    setQuality(q) { quality = q; uniforms.uCells.value = q === 'low' ? 1 : 2; },
    dispose() {
      disc.material.dispose();
      halo.material.dispose();
      object.clear();
      releaseGeometry();
    },
  };
}
