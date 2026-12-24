/**
 * Shader viewer. Query: body, phase (deg, Sun-body-camera), dist (radii), lat, lon (sub-camera point),
 * sunlat (Sun's latitude), fov, q, t (freeze time), sky=0, ui=0, occ=lon,lat,distRadii,radiusKm[,offsetRadii] (shadow caster placed towards the
 * Sun as seen from that surface point), look=dx,dy (view offset in radii), bench=1,
 * jd=now|number (real attitude and Sun from the ephemeris; lon is then relative to the subsolar longitude).
 */
import { type BufferGeometry, LoadingManager, type Mesh, PerspectiveCamera, Quaternion, Scene, type ShaderMaterial, Vector3, WebGLRenderer } from 'three';
import type { Occluder, Quality, VisualContext } from '@/contracts/types';
import { BODIES } from '@/data/bodies';
import { ephemeris } from '@/sim/ephemeris';
import { Pipeline } from '@/engine/pipeline';
import { createBodyVisual, createSky } from '../index';

const Q = new URLSearchParams(location.search);
const num = (k: string, d: number) => (Q.has(k) ? Number(Q.get(k)) : d);
const rad = Math.PI / 180;
const quality = (Q.get('q') ?? 'medium') as Quality;
const source = BODIES.find((b) => b.id === (Q.get('body') ?? 'earth'))!;
const body = Q.has('nomap') ? { ...source, textures: {} } : source;

const select = document.querySelector('select')!;
if (Q.get('ui') === '0') select.remove();
for (const b of BODIES) select.add(new Option(b.name, b.id, false, b.id === body.id));
select.onchange = () => { Q.set('body', select.value); location.search = Q.toString(); };

const canvas = document.querySelector('canvas')!;
const renderer = new WebGLRenderer({ canvas, logarithmicDepthBuffer: true, antialias: false, powerPreference: 'high-performance' });
renderer.debug.checkShaderErrors = true;
renderer.setPixelRatio(num('dpr', devicePixelRatio));
renderer.setSize(innerWidth, innerHeight, false);
renderer.setClearColor(0, 1);
const pipeline = new Pipeline(renderer);
const w = canvas.width, h = canvas.height;
pipeline.configure(quality, w, h);
pipeline.fade = 1;

const camera = new PerspectiveCamera(num('fov', 40), w / h, 0.01, 1e12);
const scene = new Scene(), skyScene = new Scene();
const manager = new LoadingManager();
let pending = true;
manager.onLoad = () => { pending = false; };
const visual = createBodyVisual(body, quality, manager);
const sky = createSky(manager);
scene.add(visual.object);
skyScene.add(sky.object);

// An arbitrary attitude, so any confusion between body and render axes shows up at once.
const attitude = new Quaternion().setFromAxisAngle(new Vector3(0.3, 0.2, 0.9).normalize(), 0.41);
const jd = Q.get('jd') === 'now' ? Date.now() / 86400000 + 2440587.5 : num('jd', 0);
const realSun = new Vector3();
if (jd) {
  ephemeris.orientation(body.id, jd, attitude);
  ephemeris.systemPosition(body.id, jd, realSun).negate().normalize();
}
visual.object.quaternion.copy(attitude);
const dirAt = (lonDeg: number, latDeg: number) => {
  const l = lonDeg * rad, b = latDeg * rad;
  return new Vector3(Math.cos(b) * Math.cos(l), Math.sin(b), -Math.cos(b) * Math.sin(l));
};
const sunLocal = realSun.clone().applyQuaternion(attitude.clone().invert());
if (jd) console.info('subsolar latitude', (Math.asin(sunLocal.y) / rad).toFixed(2));
const lon = num('lon', 0) + (jd ? Math.atan2(-sunLocal.z, sunLocal.x) / rad : 0), lat = num('lat', 0), dist = num('dist', 3);
const camBody = dirAt(lon, lat).multiplyScalar(dist * body.equatorialRadiusKm);
// Positive phase puts the Sun to the left (west); sunlat overrides its height.
const sunBody = jd ? sunLocal : dirAt(lon - num('phase', 60), num('sunlat', lat * Math.cos(num('phase', 60) * rad)));
const cam = camBody.clone().applyQuaternion(attitude);
const sun = sunBody.clone().applyQuaternion(attitude);
const AU = 149597870.7;
const SMA: Record<string, number> = { mercury: 0.387, venus: 0.723, earth: 1, moon: 1, mars: 1.524, phobos: 1.524, deimos: 1.524, jupiter: 5.2, io: 5.2, europa: 5.2, ganymede: 5.2, callisto: 5.2, saturn: 9.58, titan: 9.58, uranus: 19.2, neptune: 30.1, triton: 30.1, pluto: 39.5, charon: 39.5 };
const occluders: Occluder[] = [];
if (Q.has('occ')) {
  const [ol, ob, od, or, off = 1] = Q.get('occ')!.split(',').map(Number);
  const p = dirAt(ol, ob).multiplyScalar(off * body.equatorialRadiusKm).applyQuaternion(attitude).addScaledVector(sun, od * body.equatorialRadiusKm);
  occluders.push({ position: p, radiusKm: or });
}

camera.up.copy(new Vector3(0, 1, 0).applyQuaternion(attitude));
visual.object.position.copy(cam).negate();
camera.lookAt(visual.object.position);
const [lx, ly] = (Q.get('look') ?? '0,0').split(',').map(Number);
if (lx || ly) {
  const right = new Vector3(1, 0, 0).applyQuaternion(camera.quaternion), up = new Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
  camera.lookAt(visual.object.position.clone().addScaledVector(right, lx * body.equatorialRadiusKm).addScaledVector(up, ly * body.equatorialRadiusKm));
}
camera.updateMatrixWorld();

const ctx: VisualContext = {
  renderer, time: 0, jd: 2461000.5, sunDirection: sun, sunDistanceKm: (SMA[body.id] ?? 9.58) * AU,
  cameraPosition: cam, screenRadiusPx: Math.tan(Math.asin(Math.min(0.9999, 1 / dist))) / Math.tan(camera.fov * rad / 2) * innerHeight / 2,
  displayScale: 1, occluders,
};
if (Q.get('sky') === '0') skyScene.visible = false;
const start = performance.now();
const frame = () => {
  ctx.time = Q.has('t') ? num('t', 0) : 100 + (performance.now() - start) / 1000;
  visual.update(ctx);
  sky.update(ctx.time, renderer.getPixelRatio());
  pipeline.render(skyScene, scene, camera);
};
// ablate=child index to drop (0 surface, 1 shell, 2 rings), for profiling.
if (Q.has('ablate')) visual.object.remove(visual.object.children[num('ablate', 0)]);
if (Q.has('steps')) visual.object.traverse((o) => { const u = (o as Mesh<BufferGeometry, ShaderMaterial>).material?.uniforms; if (u?.uSteps) u.uSteps.value = num('steps', 7); });
const first = performance.now(); let n = 0, settled = 0;
const state = window as unknown as { READY: boolean; BENCH: unknown };
const loop = async () => {
  frame(); n++;
  if (n === 1) { renderer.getContext().finish(); console.info('first frame ms', Math.round(performance.now() - first)); }
  if (!pending && ++settled === 90) {
    if (Q.has('bench')) { state.BENCH = await bench(); frame(); }
    state.READY = true;
    if (Q.has('still')) return;
  }
  requestAnimationFrame(loop);
};
/** Median GPU time of the body's own draw calls (timer query), so other load on the GPU matters less. */
async function bench() {
  const gl = renderer.getContext() as WebGL2RenderingContext;
  const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
  if (!ext) return 'no timer query';
  const measure = async (skyToo: boolean) => {
    const out: number[] = [];
    for (let i = 0; i < 40; i++) {
      visual.update(ctx);
      renderer.setRenderTarget(pipeline.target);
      renderer.clear();
      const q = gl.createQuery()!;
      gl.beginQuery(ext.TIME_ELAPSED_EXT, q);
      if (skyToo) renderer.render(skyScene, camera);
      renderer.render(scene, camera);
      gl.endQuery(ext.TIME_ELAPSED_EXT);
      gl.flush();
      await new Promise((r) => setTimeout(r, 12));
      while (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) await new Promise((r) => setTimeout(r, 4));
      if (!gl.getParameter(ext.GPU_DISJOINT_EXT)) out.push(gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6);
      gl.deleteQuery(q);
    }
    out.sort((x, y) => x - y);
    return [out[out.length >> 2], out[out.length >> 1]].map((v) => +v.toFixed(2));
  };
  const body = await measure(false), withSky = await measure(true);
  // Clear, MSAA store and resolve alone: subtract to get what the shaders cost.
  scene.visible = false;
  const empty = await measure(false);
  scene.visible = true;
  return { w, h, bodyMs_p25_p50: body, withSkyMs: withSky, emptyMs: empty };
}
loop();
