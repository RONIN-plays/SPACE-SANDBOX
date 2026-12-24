import {
  BackSide, Color, CustomBlending, Group, Mesh, OneFactor, OneMinusSrcAlphaFactor, Quaternion, ShaderMaterial,
  Vector2, Vector3, Vector4, type BufferGeometry, type IUniform, type LoadingManager, type Texture, type WebGLRenderer,
  type WebGLRenderTarget,
} from 'three';
import type { BodyData, BodyVisual, Quality, VisualContext } from '@/contracts/types';
import { bakeSurface, bakeWithoutGaps, type Bake } from './bake';
import { irregularGeometry, releaseGeometry, retainGeometry, sphereFor } from './geometry';
import { profileFor, seeded, type AtmosphereProfile } from './profiles';
import { createRings, loadRingScan, ringExtent, ringProfile } from './rings';
import { programReady } from './ready';
import { shellFragment, shellVertex, surfaceFragment, surfaceVertex } from './surface.glsl';
import { ensureVolumes, volumes } from './volumes';
import { BLACK, MapSlot, WHITE } from './textures';

const SUN_RADIUS_KM = 695700; // IAU 2015 nominal
/** Radiance of a white Lambert surface at noon. The same for every body: see the note in glsl.ts. */
const SUNLIGHT = 1.45;

const OCTAVES: Record<Quality, number> = { low: 2, medium: 4, high: 6 };
const CRATER_OCTAVES: Record<Quality, number> = { low: 0, medium: 2, high: 3 };
const ATMOSPHERE_STEPS: Record<Quality, number> = { low: 5, medium: 7, high: 12 };

/** Radians per device pixel at a typical field of view and 1080 lines. */
const PIXEL_ANGLE = 6e-4;

const inverse = new Quaternion();
const scratch = new Vector3();
const vec = (c: readonly number[]) => new Vector3(c[0], c[1], c[2]);

function atmosphereUniforms(a: AtmosphereProfile, radiusKm: number): Record<string, IUniform> {
  return {
    uTop: { value: a.topKm / radiusKm },
    uScaleH: { value: new Vector2(a.scaleRKm / radiusKm, a.scaleMKm / radiusKm) },
    uTauR: { value: vec(a.tauR) }, uTauAbs: { value: vec(a.tauAbs) },
    uTauM: { value: vec(a.tauM) }, uTauMAbs: { value: vec(a.tauMAbs) },
    uG: { value: a.g }, uMulti: { value: a.multi },
  };
}

export function createPlanet(body: BodyData, initialQuality: Quality, manager: LoadingManager): BodyVisual {
  const profile = profileFor(body);
  const a = body.equatorialRadiusKm, f = body.polarRadiusKm / a;
  const object = new Group();
  object.name = body.id;
  let quality = initialQuality;

  const rnd = seeded(body.id);
  const seed = new Vector3(rnd() * 60 + 5, rnd() * 60 + 5, rnd() * 60 + 5);
  const tint = new Color(body.color);
  if (profile.veilColor) tint.setRGB(...profile.veilColor);

  const occ = [0, 1, 2, 3].map(() => new Vector4(0, 0, 0, 0)); // Vector4's w defaults to 1
  const shared = {
    uCam: { value: new Vector3(0, 0, 10) }, uSun: { value: new Vector3(1, 0, 0) }, uSunS: { value: new Vector3(1, 0, 0) },
    uF: { value: f }, uE: { value: SUNLIGHT * profile.gain },
    uOcc: { value: occ }, uSunAng: { value: 0.00465 }, uUmbraGlow: { value: new Vector3() },
    uNoiseVol: volumes.noise, uCraterVol: volumes.crater, uCellVol: volumes.cells,
    uSteps: { value: ATMOSPHERE_STEPS[quality] },
    ...(profile.atmosphere ? atmosphereUniforms(profile.atmosphere, a) : {}),
  };

  // --- maps -------------------------------------------------------------------------------------
  const t = body.textures;
  object.userData.procedural = !t.map;
  const maps = {
    map: t.map ? new MapSlot(t.map, true, manager, () => { object.userData.procedural = true; }) : null,
    normal: t.normal ? new MapSlot(t.normal, false, manager) : null,
    night: t.night ? new MapSlot(t.night, true, manager) : null,
    clouds: t.clouds ? new MapSlot(t.clouds, false, manager) : null,
    spec: t.specular ? new MapSlot(t.specular, false, manager) : null,
  };
  let baked: WebGLRenderTarget | null = null;

  const uniforms = {
    ...shared,
    uMap: { value: WHITE as Texture }, uNormalMap: { value: WHITE as Texture }, uNight: { value: BLACK as Texture },
    uClouds: { value: BLACK as Texture }, uSpec: { value: BLACK as Texture },
    uHas: { value: new Vector4(0, 0, 0, 0) }, uSlopes: { value: 0 }, uGamma2: { value: 0 }, uSaturation: { value: profile.saturation }, uGrade: { value: vec(profile.tint) }, uHasMap: { value: 0 },
    uTint: { value: tint }, uVeil: { value: profile.veil },
    uGaps: { value: profile.gapAt ? 1 : 0 },
    uBump: { value: profile.bump }, uDetail: { value: profile.detail }, uDetailFreq: { value: 160 },
    uCraters: { value: profile.craters }, uOct: { value: OCTAVES[quality] }, uCraterOct: { value: CRATER_OCTAVES[quality] },
    uTime: { value: 0 }, uSeed: { value: seed },
    uRingMap: { value: BLACK as Texture }, uRingR: { value: new Vector2(2, 3) }, uRingGain: { value: 0.05 },
  };

  // --- meshes -----------------------------------------------------------------------------------
  const irregular: BufferGeometry | null = profile.axesKm ? irregularGeometry(body.id, profile.axesKm, a) : null;
  const defines: Record<string, string> = { [`LOOK_${profile.look.toUpperCase()}`]: '' };
  if (profile.atmosphere) defines.ATMO = '';
  if (body.id === 'titan') defines.THICK_HAZE = '';
  if (body.rings && body.id === 'saturn') defines.RINGED = '';
  if (irregular) defines.IRREGULAR = '';
  const material = new ShaderMaterial({ vertexShader: surfaceVertex, fragmentShader: surfaceFragment, uniforms, defines });
  const surface = new Mesh<BufferGeometry, ShaderMaterial>(irregular ?? sphereFor(1, quality), material);
  if (irregular) surface.scale.setScalar(a); else surface.scale.set(a, a * f, a);
  object.add(surface);

  let shell: Mesh<BufferGeometry, ShaderMaterial> | null = null;
  if (profile.atmosphere) {
    const k = (1 + profile.atmosphere.topKm / a) * 1.001;
    shell = new Mesh(sphereFor(700, 'high') as BufferGeometry, new ShaderMaterial({
      vertexShader: shellVertex, fragmentShader: shellFragment,
      uniforms: { ...shared, uShell: { value: k } },
      side: BackSide, transparent: true, depthWrite: false,
      blending: CustomBlending, blendSrc: OneFactor, blendDst: OneMinusSrcAlphaFactor,
    }));
    shell.scale.set(a * k, a * f * k, a * k);
    shell.renderOrder = 2;
    object.add(shell);
  }

  let disposed = false;
  let rings: Mesh | null = null;
  let ringTexture: Texture | null = null;
  if (body.rings) {
    const extent = ringExtent(body);
    uniforms.uRingR.value.set(extent[0] / a, extent[1] / a);
    ringTexture = ringProfile(body, extent);
    uniforms.uRingMap.value = ringTexture;
    if (body.rings.texture) loadRingScan(body.rings.texture, extent, manager, (scan) => {
      if (disposed) { scan.dispose(); return; }
      ringTexture?.dispose();
      ringTexture = uniforms.uRingMap.value = scan;
    });
    rings = createRings(body, shared, uniforms.uRingMap, uniforms.uRingR);
    rings.scale.setScalar(a);
    object.add(rings);
  }
  retainGeometry();

  let bake: Bake | null = null;
  let mapped = false;
  const useBaked = (rt: WebGLRenderTarget) => {
    baked = rt;
    uniforms.uMap.value = rt.textures[0];
    uniforms.uGamma2.value = 1;
    uniforms.uHasMap.value = 1;
    mapped = true;
  };
  const adopt = (ctx: VisualContext) => {
    const r = ctx.renderer;
    if (!mapped && maps.map) {
      const m = maps.map.get(r);
      if (m && profile.gapAt) {
        bake ??= bakeWithoutGaps(r, m, maps.map.width, profile.gapAt);
        const rt = bake.step(r);
        if (rt) { useBaked(rt); uniforms.uDetailFreq.value = maps.map.width / 24; maps.map.dispose(); }
      } else if (m) {
        uniforms.uMap.value = m;
        uniforms.uHasMap.value = 1;
        mapped = true;
        // Invented detail starts just below the map's own resolution.
        uniforms.uDetailFreq.value = maps.map.width / 24;
      }
    }
    if (!mapped && (!maps.map || maps.map.state === 'failed') && ctx.screenRadiusPx > 3) {
      const width = quality === 'low' ? 1024 : 2048;
      bake ??= bakeSurface(r, tint, seed, profile.proc, profile.look === 'cloudy', width);
      const rt = bake.step(r);
      if (rt) {
        useBaked(rt);
        uniforms.uNormalMap.value = rt.textures[1];
        uniforms.uSlopes.value = 1;
        uniforms.uSaturation.value = 1;
        uniforms.uGrade.value.set(1, 1, 1);
        uniforms.uDetailFreq.value = width / 24;
      }
    }
    adoptExtra(r, maps.normal, uniforms.uNormalMap, 0);
    adoptExtra(r, maps.night, uniforms.uNight, 1);
    adoptExtra(r, maps.clouds, uniforms.uClouds, 2);
    adoptExtra(r, maps.spec, uniforms.uSpec, 3);
  };
  const adoptExtra = (r: WebGLRenderer, slot: MapSlot | null, u: IUniform<Texture>, i: number) => {
    const has = uniforms.uHas.value;
    if (!slot || has.getComponent(i)) return;
    const m = slot.get(r);
    if (m) { u.value = m; has.setComponent(i, 1); }
  };

  return {
    object,
    update(ctx) {
      ensureVolumes(ctx.renderer);
      const px = ctx.screenRadiusPx;
      const visible = px > 0.3;
      surface.visible = visible && programReady(ctx.renderer, material);
      if (shell) shell.visible = px > 4 && programReady(ctx.renderer, shell.material);
      if (rings) rings.visible = px > 1.5 && programReady(ctx.renderer, rings.material as ShaderMaterial);
      if (!visible) return;

      inverse.copy(object.quaternion).invert();
      const sun = shared.uSun.value.copy(ctx.sunDirection).applyQuaternion(inverse);
      shared.uSunS.value.set(sun.x, sun.y / f, sun.z).normalize();
      shared.uCam.value.copy(ctx.cameraPosition).applyQuaternion(inverse).divideScalar(a);
      shared.uSunAng.value = SUN_RADIUS_KM / Math.max(ctx.sunDistanceKm, SUN_RADIUS_KM);
      if (px < 2) { for (const o of occ) o.w = 0; return; }

      let earthShadow = 0;
      for (let i = 0; i < 4; i++) {
        const o = ctx.occluders[i];
        if (!o) { occ[i].w = 0; continue; }
        const v = scratch.copy(o.position).applyQuaternion(inverse).divideScalar(a);
        occ[i].set(v.x, v.y, v.z, o.radiusKm / a);
        if (body.id === 'moon' && o.radiusKm > 6000) earthShadow = 1;
      }
      // Sunlight bent through Earth's air is really ~1e-4 of full sunlight; shown ~1000x brighter,
      // the way a long eclipse exposure records it.
      shared.uUmbraGlow.value.set(0.32, 0.10, 0.055).multiplyScalar(earthShadow);

      uniforms.uTime.value = ctx.time % 36000;
      adopt(ctx);
      // Only as many octaves as the nearest ground can resolve (each is one texture fetch).
      const altitude = Math.max(1e-5, shared.uCam.value.length() - 1);
      const perPixel = altitude * PIXEL_ANGLE;
      const count = (freq: number, finest: number, ratio: number, most: number) =>
        Math.max(0, Math.min(most, Math.ceil(Math.log(finest / (freq * perPixel)) / Math.log(ratio))));
      const f0 = uniforms.uDetailFreq.value;
      if (profile.look === 'cloudy') uniforms.uOct.value = profile.detail ? count(150 * 1.8, 0.45, 2.2, Math.min(5, OCTAVES[quality])) : 0;
      else {
        // Steps up only near the ground, where the base octaves have all grown larger than a few pixels.
        const near = count(f0, 0.06, 2.13, OCTAVES[quality] + (profile.look === 'earth' ? 1 : 3));
        uniforms.uOct.value = Math.max(near, count(f0, 0.2, 2.13, OCTAVES[quality]));
        uniforms.uCraterOct.value = profile.craters ? Math.max(count(f0 * 0.35, 0.03, 2.9, CRATER_OCTAVES[quality] + 1), count(f0 * 0.35, 0.09, 2.9, CRATER_OCTAVES[quality])) : 0;
      }
      if (!irregular) {
        const g = sphereFor(px, quality);
        if (surface.geometry !== g) surface.geometry = g;
      }
    },
    setQuality(q) {
      quality = q;
      shared.uSteps.value = ATMOSPHERE_STEPS[q];
    },
    dispose() {
      disposed = true;
      for (const m of Object.values(maps)) m?.dispose();
      bake?.dispose();
      baked?.dispose();
      ringTexture?.dispose();
      material.dispose();
      shell?.material.dispose();
      if (rings) { rings.geometry.dispose(); (rings.material as ShaderMaterial).dispose(); }
      irregular?.dispose();
      object.clear();
      releaseGeometry();
    },
  };
}
