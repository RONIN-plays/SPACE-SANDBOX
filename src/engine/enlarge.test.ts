import { describe, expect, it } from 'vitest';
import { BODIES } from '@/data/bodies';
import { enlargedRadius, maxRadius, ringExtent, solveEnlarge } from './enlarge';

const table = solveEnlarge(BODIES);
const get = (id: string) => table.get(id)!;
/** Display geometry part-way through the animation (both scales grow geometrically). */
const at = (t: number) => (b: (typeof BODIES)[number]) => ({
  r: maxRadius(b) * get(b.id).radiusScale ** t,
  a: (b.semiMajorAxisKm ?? 0) * get(b.id).distanceScale ** t,
  e: b.eccentricity ?? 0,
});

describe('enlarge', () => {
  it('covers every body, only ever enlarges, and keeps size order', () => {
    expect(table.size).toBe(BODIES.length);
    const sorted = [...BODIES].sort((a, b) => maxRadius(a) - maxRadius(b));
    let prev = 0;
    for (const b of sorted) {
      expect(get(b.id).radiusScale).toBeGreaterThan(1);
      const r = maxRadius(b) * get(b.id).radiusScale;
      expect(r).toBeGreaterThanOrEqual(prev);
      prev = r;
    }
    expect(enlargedRadius(1e12)).toBe(1e12);
  });

  for (const t of [0, 0.25, 0.5, 0.75, 1]) {
    it(`no body or moon system reaches a neighbour's orbit (t=${t})`, () => {
      const show = at(t);
      for (const parent of BODIES) {
        const kids = BODIES.filter((b) => b.parentId === parent.id)
          .sort((a, b) => a.semiMajorAxisKm! - b.semiMajorAxisKm!);
        let edge = show(parent).r * ringExtent(parent);
        let trueAphelion = 0;
        for (const k of kids) {
          const { r, a, e } = show(k);
          const moons = BODIES.filter((b) => b.parentId === k.id).map(show);
          const extent = Math.max(r * ringExtent(k), ...moons.map((m) => m.a * (1 + m.e) + m.r));
          const crossing = k.semiMajorAxisKm! * (1 - e) < trueAphelion; // Neptune/Pluto
          if (!crossing) expect(a * (1 - e) - extent, `${k.id} vs inner neighbour`).toBeGreaterThan(edge);
          edge = Math.max(edge, a * (1 + e) + extent);
          trueAphelion = Math.max(trueAphelion, k.semiMajorAxisKm! * (1 + e));
        }
      }
    });
  }
});
