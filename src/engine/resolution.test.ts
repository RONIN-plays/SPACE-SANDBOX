import { describe, expect, it } from 'vitest';
import { Resolution } from './resolution';

const run = (r: Resolution, ms: number, seconds: number) => {
  let n = 0;
  for (let t = 0; t < seconds; t += ms / 1000) if (r.sample(ms, ms / 1000)) n++;
  return n;
};

describe('adaptive resolution', () => {
  it('caps by quality and respects the device', () => {
    const r = new Resolution();
    expect([r.ratio('low', 3), r.ratio('medium', 3), r.ratio('high', 3), r.ratio('high', 1)]).toEqual([1, 1.25, 2, 1]);
  });
  it('ignores brief dips and stalls, reacts to sustained slowness', () => {
    const r = new Resolution();
    for (let i = 0; i < 10; i++) { run(r, 30, 0.8); run(r, 16.7, 2); }
    run(r, 400, 10);
    expect(r.ratio('medium', 2)).toBe(1.25);
    expect(run(r, 30, 3)).toBe(1);
    expect(r.ratio('medium', 2)).toBeLessThan(1.25);
  });
  it('does not hunt between two levels', () => {
    const r = new Resolution();
    let changes = 0;
    // Slow at full size, fast one step down: the worst case for oscillation.
    for (let t = 0; t < 600;) {
      const ms = r.ratio('medium', 2) === 1.25 ? 25 : 16.7;
      t += ms / 1000;
      if (r.sample(ms, ms / 1000)) changes++;
    }
    expect(changes).toBeLessThan(16);
  });
});
