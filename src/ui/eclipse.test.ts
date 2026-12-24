import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { BODIES, getBody } from '@/data/bodies';
import { ephemeris } from '@/sim/ephemeris';
import { EclipseWatch, shade } from './eclipse';

const jd = (iso: string) => Date.parse(iso) / 86400000 + 2440587.5;
const text = (id: string, t: number) => new EclipseWatch(getBody(id), BODIES, ephemeris, () => new Vector3()).text(t);

describe('shadow cones', () => {
  const AU = 149597870.7, SUN = 695700, EARTH = 6371, MOON = 1737.4;
  const occ = { x: AU, y: 0, z: 0 };
  const at = (behind: number, off: number) => shade({ x: AU + behind, y: off, z: 0 }, MOON, occ, EARTH, SUN);
  it('grades umbra, penumbra and clear', () => {
    expect(at(384400, 0)).toBe('full');
    expect(at(384400, 4600)).toBe('part'); // straddles the umbra's edge
    expect(at(384400, 7500)).toBe('part'); // penumbra only
    expect(at(384400, 11000)).toBe(null);
  });
  it('ignores bodies on the sunward side', () => expect(at(-384400, 0)).toBe(null));
  it('has no total shadow past the umbra tip', () => expect(at(1.5e6, 0)).toBe('part'));
  it('ignores a shadow too faint to see', () => expect(shade({ x: AU + 1e6, y: 0, z: 0 }, 5000, occ, 10, SUN)).toBe(null));
});

describe('real eclipses', () => {
  it('Phobos, 24 December 2026', () => {
    const t = jd('2026-12-24T09:19:00Z');
    expect(text('phobos', t)).toBe('In Mars\u2019s shadow');
    expect(text('phobos', t + 0.15)).toBe('');
  });
  it('total lunar eclipse, 14 March 2025', () => {
    expect(text('moon', jd('2025-03-14T06:59:00Z'))).toBe('In Earth\u2019s shadow');
    expect(text('moon', jd('2025-03-14T05:30:00Z'))).toBe('Partly in Earth\u2019s shadow');
    expect(text('moon', jd('2025-03-15T06:59:00Z'))).toBe('');
  });
  it('total solar eclipse, 8 April 2024', () => {
    const t = jd('2024-04-08T18:17:00Z');
    expect(text('earth', t)).toBe('The Moon\u2019s shadow is crossing Earth');
    expect(text('moon', t)).toBe('');
    expect(text('earth', t + 1)).toBe('');
  });
  it('an ordinary new moon is not an eclipse', () => expect(text('earth', jd('2024-05-08T03:22:00Z'))).toBe(''));
  it('the Sun is never eclipsed', () => expect(text('sun', jd('2024-04-08T18:17:00Z'))).toBe(''));
});
