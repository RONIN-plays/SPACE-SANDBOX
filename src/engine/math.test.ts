import { describe, expect, it } from 'vitest';
import {
  AU_KM, clampLnAltitude, distanceFromLnAltitude, flightDuration, flightFraction, flightMode, flightRemaining,
  framingDistance, logLerp, orbitSensitivity, resizeShift, smootherstep, softKeepOut, unwrapNear, wrapAngle, zoomLnAltitude,
} from './math';

describe('log-altitude zoom', () => {
  it('changes altitude by the same ratio at every height', () => {
    for (const alt of [100, 1e4, 1e8]) {
      const z = Math.exp(zoomLnAltitude(Math.log(alt), 0.2, 6371));
      expect(z / alt).toBeCloseTo(Math.exp(0.2), 9);
    }
  });
  it('never enters a body and reaches 1.001 radii and 100 AU', () => {
    for (const R of [11, 6371, 695700]) {
      const lo = distanceFromLnAltitude(zoomLnAltitude(5, -1e3, R), R);
      expect(lo / R).toBeCloseTo(1.001, 9);
      expect(distanceFromLnAltitude(zoomLnAltitude(5, 1e3, R), R)).toBeGreaterThan(100 * AU_KM);
    }
  });
  it('is reversible away from the limits', () => {
    expect(zoomLnAltitude(zoomLnAltitude(9, 1.3, 6371), -1.3, 6371)).toBeCloseTo(9, 12);
    expect(clampLnAltitude(9, 6371)).toBe(9);
  });
  it('drags the surface with the pointer when low, and caps when far', () => {
    const t = Math.tan(Math.PI / 8);
    expect(orbitSensitivity(10, 6371, t, 1000)).toBeLessThan(1e-5);
    expect(orbitSensitivity(1e9, 6371, t, 1000)).toBeCloseTo(Math.PI / 1000, 12);
  });
});

describe('camera height when bodies are enlarged', () => {
  const [R, big] = [6371, 4e6];
  it('keeps close framing, never ends inside the body, and undoes itself', () => {
    for (const alt of [2 * R, 7 * R, 100 * R, 3e6, 1e9]) {
      const a = Math.log(alt);
      const to = a + resizeShift(a, R, big, null);
      expect(Math.exp(to)).toBeGreaterThanOrEqual(Math.min(alt / R, 8) * big * 0.999);
      expect(Math.exp(to + resizeShift(to, big, R, { from: a, to })) / alt).toBeCloseTo(1, 9);
    }
    expect(resizeShift(Math.log(1e9), R, big, null)).toBe(0);
  });
  it('does not dive when switched off from a wide view', () => {
    expect(resizeShift(Math.log(6e8), 2.6e7, 695700, null)).toBeCloseTo(0, 12);
  });
});

describe('flight interpolation', () => {
  const earthToMars = [2e4, 2.5e4, 2e8] as const;
  it('hits both ends exactly and is monotone', () => {
    const [a, b, L] = earthToMars;
    expect(flightFraction(a, b, L, 0) * L).toBeCloseTo(a, 5);
    expect(flightRemaining(a, b, L, 1) * L).toBeCloseTo(b, 5);
    let prev = -1;
    for (let i = 0; i <= 500; i++) {
      const u = flightFraction(a, b, L, i / 500);
      expect(u).toBeGreaterThan(prev);
      expect(u + flightRemaining(a, b, L, i / 500)).toBeCloseTo(1, 12);
      prev = u;
    }
  });
  it('never comes closer than either end distance', () => {
    const [a, b, L] = earthToMars;
    for (let i = 0; i <= 200; i++) {
      expect(flightFraction(a, b, L, i / 200) * L).toBeGreaterThanOrEqual(a * (1 - 1e-9));
      expect(flightRemaining(a, b, L, i / 200) * L).toBeGreaterThanOrEqual(b * (1 - 1e-9));
    }
  });
  it('departs and arrives at a bounded zoom rate per frame', () => {
    const [a, b, L] = earthToMars;
    const frames = flightDuration(a, b, L) * 60;
    for (let i = 0; i < frames; i++) {
      const u0 = flightFraction(a, b, L, smootherstep(i / frames));
      const u1 = flightFraction(a, b, L, smootherstep((i + 1) / frames));
      expect(u1 / u0).toBeLessThan(1.25);
    }
  });
  it('picks an anchor that suits the geometry', () => {
    expect(flightMode(2e4, 2e4, 2e8)).toBe('between');
    expect(flightMode(2e4, 1e10, 1.5e8)).toBe('fromSource');
    expect(flightMode(1e10, 2e4, 1.5e8)).toBe('toTarget');
    expect(flightMode(2e4, 2e4, 0)).toBe('toTarget');
  });
  it('lasts 2.5 to 5 seconds', () => {
    for (const [a, b, L] of [[2e4, 2e4, 0], [66, 80, 6e9], [2e4, 1.2e4, 3.8e5], [1e10, 60, 6e9], [60, 1e10, 6e9]]) {
      const d = flightDuration(a, b, L);
      expect(d).toBeGreaterThanOrEqual(2.5);
      expect(d).toBeLessThanOrEqual(5);
    }
    expect(flightDuration(66, 80, 6e9)).toBeGreaterThan(flightDuration(2e4, 1.2e4, 3.8e5));
  });
  it('frames, eases and unwraps', () => {
    const d = framingDistance(6371, Math.tan(Math.PI / 8), 1 / 3);
    expect(6371 / Math.sqrt(d * d - 6371 * 6371) / Math.tan(Math.PI / 8)).toBeCloseTo(1 / 3, 9);
    expect(smootherstep(0.5)).toBe(0.5);
    expect(logLerp(1, 100, 0.5)).toBeCloseTo(10, 9);
    expect(wrapAngle(3 * Math.PI)).toBeCloseTo(Math.PI, 12);
    expect(unwrapNear(-3.1, 3.1)).toBeCloseTo(2 * Math.PI - 3.1, 12);
  });
  it('keep-out is continuous and never penetrates', () => {
    expect(softKeepOut(0, 10)).toBe(10);
    expect(softKeepOut(20, 10)).toBe(20);
    expect(softKeepOut(19.9999, 10)).toBeCloseTo(19.9999, 6);
  });
});
