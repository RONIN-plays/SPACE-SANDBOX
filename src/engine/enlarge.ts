import type { BodyData } from '@/contracts/types';

/**
 * "Enlarge" display law. One readable rule for every body:
 *
 *     shown radius = K * trueRadius^0.4      (K set so Earth is shown ~4 million km in radius)
 *
 * Ordering by size is preserved and the ratio between any two bodies is compressed to its 0.4 power.
 * Planet orbits keep their true size. Moons would be buried inside their enlarged planet, so each
 * moon's orbit is multiplied by one constant (shape, tilt and phase stay true), spaced by the log
 * of the true orbit ratio. K shrinks if anything would touch a neighbour's orbit.
 */
export const ENLARGE_EXPONENT = 0.4;
export const ENLARGE_EARTH_KM = 4e6;
const EARTH_KM = 6371;
const MOON_GAP = 0.5;

export interface EnlargeEntry { radiusScale: number; distanceScale: number }

export const maxRadius = (b: BodyData) => Math.max(b.radiusKm, b.equatorialRadiusKm, b.polarRadiusKm);
/** Body extent including rings, in units of its own radius. */
export const ringExtent = (b: BodyData) => Math.max(1, (b.rings?.outerKm ?? 0) / maxRadius(b));

export const enlargedRadius = (radiusKm: number, earthKm = ENLARGE_EARTH_KM) =>
  Math.max(radiusKm, earthKm * Math.pow(radiusKm / EARTH_KM, ENLARGE_EXPONENT));

export function solveEnlarge(bodies: readonly BodyData[]): Map<string, EnlargeEntry> {
  let earthKm = ENLARGE_EARTH_KM;
  for (let i = 0; i < 80; i++) {
    const r = attempt(bodies, earthKm);
    if (r) return r;
    earthKm *= 0.9;
  }
  return new Map(bodies.map((b) => [b.id, { radiusScale: 1, distanceScale: 1 }]));
}

const byAxis = (a: BodyData, b: BodyData) => (a.semiMajorAxisKm ?? 0) - (b.semiMajorAxisKm ?? 0);

function attempt(bodies: readonly BodyData[], earthKm: number): Map<string, EnlargeEntry> | null {
  const out = new Map<string, EnlargeEntry>();
  const shown = (b: BodyData) => enlargedRadius(maxRadius(b), earthKm);
  for (const root of bodies.filter((b) => b.parentId === null)) {
    out.set(root.id, { radiusScale: shown(root) / maxRadius(root), distanceScale: 1 });
    let edge = shown(root) * ringExtent(root);
    let prevAphelion = 0;
    for (const planet of bodies.filter((b) => b.parentId === root.id).sort(byAxis)) {
      const R = shown(planet);
      out.set(planet.id, { radiusScale: R / maxRadius(planet), distanceScale: 1 });
      const extent = packMoons(planet, R, bodies, shown, out);
      const a = planet.semiMajorAxisKm ?? 0;
      const e = planet.eccentricity ?? 0;
      const perihelion = a * (1 - e);
      // Orbits that already cross in radius (Neptune/Pluto) are separated in 3D, not by radius.
      if (perihelion > prevAphelion && perihelion - extent <= edge * 1.05) return null;
      prevAphelion = Math.max(prevAphelion, a * (1 + e));
      edge = Math.max(edge, a * (1 + e) + extent);
    }
  }
  return out;
}

/** Returns the enlarged extent of the planet's whole system. */
function packMoons(
  planet: BodyData, R: number, bodies: readonly BodyData[],
  shown: (b: BodyData) => number, out: Map<string, EnlargeEntry>,
) {
  let edge = R * ringExtent(planet);
  let prevA = maxRadius(planet) * ringExtent(planet);
  for (const m of bodies.filter((b) => b.parentId === planet.id).sort(byAxis)) {
    const a = m.semiMajorAxisKm ?? prevA;
    const e = m.eccentricity ?? 0;
    const r = shown(m);
    const gap = MOON_GAP * R * Math.max(0.08, Math.log(a / prevA));
    const d = (edge + gap + r) / (1 - e);
    out.set(m.id, { radiusScale: r / maxRadius(m), distanceScale: d / a });
    edge = d * (1 + e) + r;
    prevA = a;
  }
  return edge;
}
