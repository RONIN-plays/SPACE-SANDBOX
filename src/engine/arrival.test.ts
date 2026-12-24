import { Quaternion, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { BODIES } from '@/data/bodies';
import { ephemeris } from '@/sim/ephemeris';
import { ringArrival } from './arrival';

const DEG = 180 / Math.PI;
const geometry = (id: string, jd: number) => ({
  sun: ephemeris.systemPosition(id, jd, new Vector3()).negate().normalize(),
  pole: new Vector3(0, 1, 0).applyQuaternion(ephemeris.orientation(id, jd, new Quaternion())),
});

describe('arrival at ringed bodies', () => {
  const ringed = BODIES.filter((b) => b.rings).map((b) => b.id);
  it('lands on the sunlit ring face, 15-25 deg up, with a partly lit globe, through a whole Saturn year', () => {
    expect(ringed).toContain('saturn');
    for (const id of ringed) for (let y = 0; y < 30; y += 0.25) for (const from of [new Vector3(1, 0.3, 0), new Vector3(-1, -0.4, 2)]) {
      const { sun, pole } = geometry(id, 2461400 + y * 365.25);
      const v = ringArrival(sun, pole, from, new Vector3());
      expect(v.length()).toBeCloseTo(1, 9);
      const opening = Math.abs(Math.asin(v.dot(pole))) * DEG;
      expect(opening).toBeGreaterThan(15);
      expect(opening).toBeLessThan(25);
      if (Math.abs(sun.dot(pole)) > 0.01) expect(Math.sign(v.dot(pole))).toBe(Math.sign(sun.dot(pole)));
      const phase = v.angleTo(sun) * DEG;
      expect(phase).toBeGreaterThan(20);
      expect(phase).toBeLessThan(85);
    }
  });
  it('is south of the rings in December 2026', () => {
    const { sun, pole } = geometry('saturn', 2461399);
    expect(ringArrival(sun, pole, new Vector3(0, 1, 0), new Vector3()).dot(pole)).toBeLessThan(0);
  });
  it('copes with exact equinox and a Sun over the pole', () => {
    const pole = new Vector3(0, 1, 0);
    expect(ringArrival(new Vector3(1, 0, 0), pole, new Vector3(0, -1, 0.5), new Vector3()).y).toBeLessThan(0);
    expect(ringArrival(new Vector3(1, 0, 0), pole, new Vector3(0, 1, 0.5), new Vector3()).y).toBeGreaterThan(0);
    const v = ringArrival(new Vector3(0, 1, 0), pole, new Vector3(0, 1, 0), new Vector3());
    expect(v.length()).toBeCloseTo(1, 9);
  });
});
