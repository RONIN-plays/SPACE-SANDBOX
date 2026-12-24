import { describe, expect, it } from 'vitest';
import { Quaternion, Vector3 } from 'three';
import { BODIES, getBody } from '@/data/bodies';
import { ephemeris } from '@/sim/ephemeris';
import reference from './fixtures/horizons.json';

const vectors = reference.vectors as unknown as Record<string, number[][]>;
const subsolar = reference.subsolar as unknown as Record<string, number[][]>;
const DEG = 180 / Math.PI;
const AU = 149597870.7;
/** Horizons ecliptic J2000 -> render axes. */
const render = (x: number, y: number, z: number) => new Vector3(x, z, -y);
const out = new Vector3();
const q = new Quaternion();

/** Largest acceptable angular error (deg) seen from the parent, over 1900-2100. */
const TOLERANCE: Record<string, number> = {
  mercury: 0.05, venus: 0.05, earth: 0.05, mars: 0.05,
  jupiter: 0.01, saturn: 0.01, uranus: 0.01, neptune: 0.01, pluto: 0.01,
  moon: 0.1,
  phobos: 0.1, deimos: 0.2, io: 0.1, europa: 0.1, ganymede: 0.1, callisto: 0.1,
  mimas: 0.5, enceladus: 0.15, tethys: 0.1, dione: 0.1, rhea: 0.1, titan: 0.1, iapetus: 0.1,
  miranda: 0.15, ariel: 0.15, umbriel: 0.15, titania: 0.15, oberon: 0.15, triton: 0.05, charon: 0.05,
};

export function errors(id: string) {
  let angle = 0, km = 0, radial = 0;
  for (const [jd, x, y, z] of vectors[id]) {
    const ref = render(x, y, z);
    ephemeris.localPosition(id, jd, out);
    angle = Math.max(angle, out.angleTo(ref) * DEG);
    km = Math.max(km, out.distanceTo(ref));
    radial = Math.max(radial, Math.abs(out.length() / ref.length() - 1));
  }
  return { angle, km, radial };
}

describe('positions against JPL Horizons (1900-2100)', () => {
  it('has a fixture and a tolerance for every orbiting body', () => {
    for (const b of BODIES) {
      if (b.id === 'sun') continue;
      expect(vectors[b.id], b.id).toBeDefined();
      expect(TOLERANCE[b.id], b.id).toBeDefined();
    }
  });
  it.each(Object.keys(TOLERANCE))('%s', (id) => {
    const e = errors(id);
    console.log(`${id.padEnd(10)} max ${e.angle.toFixed(4)} deg  ${Math.round(e.km)} km  radial ${(e.radial * 100).toFixed(3)}%`);
    expect(e.angle).toBeLessThan(TOLERANCE[id]);
    expect(e.radial).toBeLessThan(0.01);
  });
});

describe('outer planets outside the Horizons table', () => {
  it('joins the Standish orbits without a jump', () => {
    for (const id of ['jupiter', 'saturn', 'uranus', 'neptune']) {
      for (const edge of [2378497, 2524594]) { // 1800 and 2200
        for (let jd = edge - 4000; jd < edge + 4000; jd += 10) {
          const a = ephemeris.localPosition(id, jd, new Vector3());
          const b = ephemeris.localPosition(id, jd + 1, new Vector3());
          expect(a.distanceTo(b)).toBeLessThan(1.4e6); // one day of motion
        }
      }
    }
  });
});

describe('frames and orientation', () => {
  it('render axes: ecliptic north is +Y and the March equinox Sun direction is +X', () => {
    // Earth near the September equinox is on the +X side of the Sun.
    ephemeris.systemPosition('earth', 2460576.0, out);
    expect(out.x / out.length()).toBeGreaterThan(0.99);
    expect(Math.abs(out.y) / out.length()).toBeLessThan(0.001);
    // A quarter year later (December solstice) Earth is toward ecliptic +Y = render -Z.
    ephemeris.systemPosition('earth', 2460666.0, out);
    expect(out.z / out.length()).toBeLessThan(-0.99);
  });

  it('Earth pole at J2000 is tilted 23.439 deg toward ecliptic +Y', () => {
    ephemeris.orientation('earth', 2451545, q);
    const pole = new Vector3(0, 1, 0).applyQuaternion(q);
    const e = 23.4392911 / DEG;
    expect(pole.angleTo(new Vector3(0, Math.cos(e), -Math.sin(e))) * DEG).toBeLessThan(0.01);
  });

  /** Sub-solar longitude (east) and latitude of a body at UTC jd, light-time corrected from `observer`. */
  function subSolarPoint(id: string, jdUtc: number, observer: string) {
    const jd = jdUtc + (jdUtc > 2441317 ? 69.184 : 32) / 86400; // UTC -> TDB, approximately
    const body = ephemeris.systemPosition(id, jd, new Vector3());
    const lt = body.distanceTo(ephemeris.systemPosition(observer, jd, new Vector3())) / 299792.458 / 86400;
    const at = ephemeris.systemPosition(id, jd - lt, new Vector3());
    const toSun = at.negate().normalize().applyQuaternion(ephemeris.orientation(id, jd - lt, q).invert());
    const b = getBody(id);
    const lat = Math.atan(Math.tan(Math.asin(toSun.y)) * (b.equatorialRadiusKm / b.polarRadiusKm) ** 2) * DEG;
    return { lon: Math.atan2(-toSun.z, toSun.x) * DEG, lat };
  }
  const wrap = (a: number) => ((((a + 180) % 360) + 360) % 360) - 180;

  it.each([
    ['earth', 'moon', 1, 0.4], // W(t) of IAU is linear in TDB; UT1 drifts from it by delta-T
    ['moon', 'earth', 1, 0.1],
    ['mars', 'earth', -1, 0.2], // Horizons gives Mars longitudes west-positive
  ] as const)('sub-solar point of %s matches Horizons', (id, observer, sign, tolerance) => {
    let lonErr = 0, latErr = 0;
    for (const [jdUtc, lon, lat] of subsolar[id]) {
      const p = subSolarPoint(id, jdUtc, observer);
      lonErr = Math.max(lonErr, Math.abs(wrap(p.lon - sign * lon)));
      latErr = Math.max(latErr, Math.abs(p.lat - lat));
    }
    console.log(`sub-solar ${id}: lon ${lonErr.toFixed(3)} deg, lat ${latErr.toFixed(3)} deg`);
    expect(lonErr).toBeLessThan(tolerance);
    expect(latErr).toBeLessThan(0.1);
  });

  const locked = BODIES.filter((b) => b.kind === 'moon');
  function lockError(id: string, jd: number) {
    const toParent = ephemeris.localPosition(id, jd, new Vector3()).negate().normalize();
    const face = new Vector3(1, 0, 0).applyQuaternion(ephemeris.orientation(id, jd, q));
    return face.angleTo(toParent) * DEG;
  }
  it.each(locked.map((b) => b.id))('%s keeps its prime meridian facing the parent, 1900-2100', (id) => {
    let worst = 0;
    for (let jd = 2415021; jd < 2488070; jd += 487.3) worst = Math.max(worst, lockError(id, jd));
    console.log(`lock ${id.padEnd(10)} ${worst.toFixed(2)} deg`);
    // Real optical libration and orbit tilt: the Moon reaches about 10 deg, others a few.
    // The IAU models of Mimas and Iapetus sit 7-11 deg off the sub-Saturn point.
    expect(worst).toBeLessThan(id === 'moon' ? 11 : id === 'mimas' || id === 'iapetus' ? 13 : 8);
  });
  it.each(locked.map((b) => b.id))('%s stays locked far from the present (1000 BC to 6000 AD)', (id) => {
    let worst = 0;
    for (let jd = 1356000; jd < 3900000; jd += 3331.7) worst = Math.max(worst, lockError(id, jd));
    expect(worst).toBeLessThan(15);
  });

  it('north pole of every body is consistent with its stated tilt and spin sense', () => {
    for (const b of BODIES) {
      const a = ephemeris.orientation(b.id, 2451545, new Quaternion());
      const later = ephemeris.orientation(b.id, 2451545 + b.rotationHours / 24 / 100, new Quaternion());
      const x0 = new Vector3(1, 0, 0).applyQuaternion(a);
      const x1 = new Vector3(1, 0, 0).applyQuaternion(later);
      const pole = new Vector3(0, 1, 0).applyQuaternion(a);
      const turned = Math.atan2(new Vector3().crossVectors(x0, x1).dot(pole), x0.dot(x1)) * DEG;
      // 1/100 of the stated period must turn the body by 3.6 deg; the sign says east or west.
      expect(Math.abs(turned), b.id).toBeGreaterThan(3.4);
      expect(Math.abs(turned), b.id).toBeLessThan(3.8);
    }
  });
});

describe('robustness', () => {
  const dates = [-1e7, 0, 625000, 1721057, 2086000, 2816000, 4000000, 1e8, NaN, Infinity];
  it.each(BODIES.map((b) => b.id))('%s is finite at any date', (id) => {
    const b = getBody(id);
    for (const jd of dates) {
      const p = ephemeris.systemPosition(id, jd, new Vector3());
      const r = ephemeris.orientation(id, jd, new Quaternion());
      const path = ephemeris.orbitPath(id, jd, 64);
      expect([p.x, p.y, p.z, r.x, r.y, r.z, r.w].every(Number.isFinite), `${id} ${jd}`).toBe(true);
      expect(path.every(Number.isFinite), `${id} orbit ${jd}`).toBe(true);
      expect(r.length()).toBeCloseTo(1, 6);
      if (b.semiMajorAxisKm && Number.isFinite(jd)) {
        const d = ephemeris.localPosition(id, jd, new Vector3()).length() / b.semiMajorAxisKm;
        expect(d, `${id} distance at ${jd}`).toBeGreaterThan(0.5);
        expect(d, `${id} distance at ${jd}`).toBeLessThan(1.6);
      }
    }
  });

  it.each(BODIES.filter((b) => b.parentId).map((b) => b.id))('%s orbit path passes through the body and closes', (id) => {
    for (const jd of [2433283.1, 2461400.3, 2480000.7]) {
      const pos = ephemeris.localPosition(id, jd, new Vector3());
      const path = ephemeris.orbitPath(id, jd, 256);
      expect(path.length).toBe(257 * 3);
      const first = new Vector3().fromArray(path, 0);
      const last = new Vector3().fromArray(path, 256 * 3);
      expect(first.distanceTo(pos) / pos.length()).toBeLessThan(1e-6);
      expect(last.distanceTo(first) / pos.length()).toBeLessThan(1e-6);
    }
  });

  it('Sun is at the origin and moons are near their parents', () => {
    expect(ephemeris.systemPosition('sun', 2460000, out).length()).toBe(0);
    expect(ephemeris.systemPosition('earth', 2451545, out).length() / AU).toBeCloseTo(0.9833, 3);
    const moon = ephemeris.systemPosition('moon', 2451545, new Vector3());
    expect(moon.distanceTo(ephemeris.systemPosition('earth', 2451545, out))).toBeLessThan(410000);
  });
});
