import { BufferAttribute, BufferGeometry, RingGeometry, SphereGeometry } from 'three';
import type { Quality } from '@/contracts/types';
import { seeded } from './profiles';
import { disposeVolumes } from './volumes';

/**
 * SphereGeometry as shipped by three already matches the body-fixed convention:
 * u = 0.5 (texture centre) lands on +X and u = 0.75 (90 deg E) on -Z, +Y north.
 */
const LEVELS = [32, 64, 128, 256, 512] as const;
const spheres = new Map<number, SphereGeometry>();

function sphere(segments: number): SphereGeometry {
  let g = spheres.get(segments);
  if (!g) {
    g = new SphereGeometry(1, segments, segments / 2);
    g.deleteAttribute('normal');
    g.deleteAttribute('uv');
    spheres.set(segments, g);
  }
  return g;
}

/** Fewest segments that keep the silhouette within about a quarter pixel of the true curve. */
export function sphereFor(screenRadiusPx: number, quality: Quality): SphereGeometry {
  const want = 4.44 * Math.sqrt(Math.max(1, screenRadiusPx)) * (quality === 'low' ? 0.7 : 1);
  for (const n of LEVELS) if (n >= want) return sphere(n);
  return sphere(512);
}

let users = 0;
export function retainGeometry(): void { users++; }
/** Shared spheres and noise volumes are freed when the last visual goes. */
export function releaseGeometry(): void {
  if (--users > 0) return;
  spheres.forEach((g) => g.dispose());
  spheres.clear();
  disposeVolumes();
}

/** Flat annulus in the equatorial plane; the shader trims the exact radii. */
export function ringGeometry(inner: number, outer: number): BufferGeometry {
  const seg = 256;
  const g = new RingGeometry(inner * 0.998, outer / Math.cos(Math.PI / seg) * 1.002, seg, 1);
  g.rotateX(-Math.PI / 2);
  g.deleteAttribute('normal');
  g.deleteAttribute('uv');
  return g;
}

/**
 * Lumpy triaxial body, in units of `unitKm`. The axis lengths are measured; the lumps are seeded
 * noise, plus Stickney on Phobos (9 km wide, near 1 N 49 W) in roughly the right place.
 */
export function irregularGeometry(id: string, axesKm: readonly number[], unitKm: number): BufferGeometry {
  const rnd = seeded(id);
  const bumps = Array.from({ length: id === 'phobos' ? 46 : 26 }, (_, i) => {
    const y = 2 * rnd() - 1, a = rnd() * 2 * Math.PI, c = Math.sqrt(1 - y * y);
    const r = id === 'phobos' ? 0.09 + 0.24 * rnd() ** 2.5 : 0.18 + 0.4 * rnd() ** 2;
    return { x: c * Math.cos(a), y, z: c * Math.sin(a), r, depth: r * (id === 'phobos' ? 0.17 : 0.09) * (i % 5 === 0 && id !== 'phobos' ? -1 : 1) };
  });
  if (id === 'phobos') {
    const lat = Math.PI / 180, lon = -49 * Math.PI / 180;
    bumps.push({ x: Math.cos(lat) * Math.cos(lon), y: Math.sin(lat), z: -Math.cos(lat) * Math.sin(lon), r: 0.40, depth: 0.10 });
  }
  const waves = Array.from({ length: 10 }, (_, i) => {
    const f = 1.3 + i * 0.55;
    return [f * (rnd() * 2 - 1) * 1.6, f * (rnd() * 2 - 1) * 1.6, f * (rnd() * 2 - 1) * 1.6, rnd() * 6.28, 0.035 / f];
  });
  const at = (x: number, y: number, z: number): [number, number, number] => {
    let k = 1;
    for (const w of waves) k += w[4] * Math.sin(w[0] * x + w[1] * y + w[2] * z + w[3]);
    for (const b of bumps) {
      const t = Math.hypot(x - b.x, y - b.y, z - b.z) / b.r;
      if (t < 1.7) k += b.depth * (0.3 * Math.exp(-(((t - 1) / 0.25) ** 2)) - Math.max(0, 1 - t * t) ** 1.5);
    }
    return [x * k * axesKm[0] / unitKm, y * k * axesKm[1] / unitKm, z * k * axesKm[2] / unitKm];
  };
  const W = 160, H = 80;
  const g = new SphereGeometry(1, W, H);
  g.deleteAttribute('uv');
  const dir = g.getAttribute('position') as BufferAttribute;
  const pos = new Float32Array(dir.count * 3), nor = new Float32Array(dir.count * 3);
  for (let i = 0; i < dir.count; i++) pos.set(at(dir.getX(i), dir.getY(i), dir.getZ(i)), i * 3);
  // Normals from grid neighbours, wrapping across the seam (column W repeats column 0).
  const row = W + 1;
  for (let j = 0; j <= H; j++) for (let i = 0; i <= W; i++) {
    const k = (j * row + i) * 3;
    if (j === 0 || j === H) { nor[k + 1] = j === 0 ? 1 : -1; continue; }
    const e = (j * row + (i + 1) % W) * 3, w = (j * row + (i - 1 + W) % W) * 3, n = k - row * 3, s = k + row * 3;
    const ux = pos[e] - pos[w], uy = pos[e + 1] - pos[w + 1], uz = pos[e + 2] - pos[w + 2];
    const vx = pos[n] - pos[s], vy = pos[n + 1] - pos[s + 1], vz = pos[n + 2] - pos[s + 2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx, l = Math.hypot(x, y, z) || 1;
    nor[k] = x / l; nor[k + 1] = y / l; nor[k + 2] = z / l;
  }
  g.setAttribute('direction', new BufferAttribute((dir.array as Float32Array).slice(), 3));
  g.setAttribute('position', new BufferAttribute(pos, 3));
  g.setAttribute('normal', new BufferAttribute(nor, 3));
  g.computeBoundingSphere();
  return g;
}
