import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { BODIES, getBody } from '@/data/bodies';
import { CREDITS } from '@/data/credits';

const file = (p: string) => fileURLToPath(new URL(`../public${p}`, import.meta.url));
const IDS = ('sun mercury venus earth moon mars phobos deimos jupiter io europa ganymede callisto saturn mimas enceladus ' +
  'tethys dione rhea titan iapetus uranus miranda ariel umbriel titania oberon neptune triton pluto charon').split(' ');

/** Width and height from a JPEG or PNG header. */
function size(path: string): [number, number] {
  const b = readFileSync(path);
  if (b.readUInt32BE(0) === 0x89504e47) return [b.readUInt32BE(16), b.readUInt32BE(20)];
  expect(b.readUInt16BE(0), path).toBe(0xffd8);
  let i = 2;
  while (i < b.length) {
    const marker = b[i + 1];
    if (marker >= 0xc0 && marker <= 0xc3) return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)];
    i += 2 + b.readUInt16BE(i + 2);
  }
  throw new Error(`no size in ${path}`);
}

describe('body data', () => {
  it('covers exactly the architecture ids', () => {
    expect(BODIES.map((b) => b.id).sort()).toEqual([...IDS].sort());
    expect(() => getBody('nope')).toThrow();
  });
  it.each(IDS)('%s is complete and self-consistent', (id) => {
    const b = getBody(id);
    expect(b.summary.length).toBeGreaterThan(20);
    expect(b.facts.length).toBeGreaterThanOrEqual(4);
    expect(b.facts.length).toBeLessThanOrEqual(6);
    expect(b.source.length).toBeGreaterThan(10);
    expect(b.polarRadiusKm).toBeLessThanOrEqual(b.radiusKm * 1.001);
    expect(b.equatorialRadiusKm).toBeGreaterThanOrEqual(b.radiusKm * 0.999);
    expect(b.massKg).toBeGreaterThan(1e14);
    expect(b.meanTempK).toBeGreaterThan(20);
    if (b.parentId) {
      const parent = getBody(b.parentId);
      // Kepler's third law ties the period, axis and masses together.
      const t = 2 * Math.PI * Math.sqrt(b.semiMajorAxisKm! ** 3 / (6.6743e-20 * (parent.massKg + b.massKg)));
      expect(t / 86400 / b.orbitalPeriodDays!).toBeCloseTo(1, 1);
    }
  });
  it('keeps a small moon\'s ellipsoid consistent with its mean radius', () => {
    for (const b of BODIES) {
      const mean = Math.cbrt(b.equatorialRadiusKm ** 2 * b.polarRadiusKm);
      expect(mean / b.radiusKm, b.id).toBeGreaterThan(0.97);
      expect(mean / b.radiusKm, b.id).toBeLessThan(1.03);
    }
  });
  it('quotes plausible surface gravity (catches mass or radius typos)', () => {
    const g = (id: string) => (6.6743e-20 * getBody(id).massKg * 1000) / getBody(id).radiusKm ** 2;
    expect(g('earth')).toBeCloseTo(9.82, 1);
    expect(g('mars')).toBeCloseTo(3.73, 1);
    expect(g('moon')).toBeCloseTo(1.62, 1);
  });
});

describe('assets', () => {
  const paths = BODIES.flatMap((b) => [...Object.values(b.textures), b.rings?.texture]).filter(Boolean) as string[];
  it.each([...paths, '/textures/milkyway.jpg'])('%s exists, is credited and has the right shape', (p) => {
    expect(existsSync(file(p))).toBe(true);
    expect(CREDITS.some((c) => c.asset === p)).toBe(true);
    const [w, h] = size(file(p));
    expect(w).toBeLessThanOrEqual(4096);
    if (!p.includes('ring')) expect(w).toBe(2 * h);
  });
  it('textures stay under 40 MB', () => {
    const total = paths.concat('/textures/milkyway.jpg').reduce((n, p) => n + readFileSync(file(p)).length, 0);
    expect(total).toBeLessThan(40e6);
  });
});

describe('sky', () => {
  const bin = readFileSync(file('/data/stars.bin'));
  const stars = new Float32Array(bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength));
  const n = stars.length / 5;
  it('has unit directions, brightest first', () => {
    expect(Number.isInteger(n)).toBe(true);
    expect(n).toBeGreaterThan(20000);
    for (let i = 0; i < n; i++) {
      const [x, y, z, v, bv] = stars.subarray(i * 5, i * 5 + 5);
      expect(Math.abs(Math.hypot(x, y, z) - 1)).toBeLessThan(1e-5);
      expect(Number.isFinite(bv)).toBe(true);
      if (i) expect(v).toBeGreaterThanOrEqual(stars[i * 5 - 2]);
    }
  });
  it('puts Sirius first and Polaris near the celestial pole, in render axes', () => {
    const e = (23.4392911 * Math.PI) / 180;
    const dir = (raDeg: number, decDeg: number) => {
      const r = (raDeg * Math.PI) / 180, d = (decDeg * Math.PI) / 180;
      const x = Math.cos(d) * Math.cos(r), y = Math.cos(d) * Math.sin(r), z = Math.sin(d);
      return [x, -Math.sin(e) * y + Math.cos(e) * z, -(Math.cos(e) * y + Math.sin(e) * z)];
    };
    const nearest = (want: number[], maxMag: number) => {
      for (let i = 0; i < n && stars[i * 5 + 3] <= maxMag; i++) {
        const dot = want[0] * stars[i * 5] + want[1] * stars[i * 5 + 1] + want[2] * stars[i * 5 + 2];
        if (dot > Math.cos((0.3 * Math.PI) / 180)) return i;
      }
      return -1;
    };
    expect(nearest(dir(101.287, -16.716), 0)).toBe(0); // Sirius
    expect(nearest(dir(37.95, 89.264), 2.5)).toBeGreaterThan(0); // Polaris
  });
  it('records the Milky Way frame', () => {
    expect(JSON.parse(readFileSync(file('/data/sky.json'), 'utf8'))).toEqual({
      frame: 'equatorial', raIncreasesLeft: true, centerLonDeg: 0,
    });
  });
});
