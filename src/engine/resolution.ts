import type { Quality } from '@/contracts/types';

const DPR_CAP: Record<Quality, number> = { low: 1, medium: 1.25, high: 2 };
const STEPS = [1, 0.85, 0.72, 0.6] as const;
const SLOW_MS = 21; // under ~48 fps
const FAST_MS = 17.6;

/**
 * Pixel ratio with gentle adaptation. Only sustained slowness lowers it, and each failed attempt to
 * raise it again doubles the wait before the next, so it settles instead of hunting.
 */
export class Resolution {
  private step = 0;
  private slow = 0;
  private fast = 0;
  private patience = 12;
  private sinceRaise = Infinity;

  ratio(quality: Quality, device: number) {
    return Math.max(0.5, Math.min(device, DPR_CAP[quality]) * STEPS[this.step]);
  }
  reset() { this.step = 0; this.slow = this.fast = 0; this.patience = 12; this.sinceRaise = Infinity; }

  /** Feed the raw frame interval; returns true when the ratio changed. */
  sample(frameMs: number, dt: number): boolean {
    this.sinceRaise += dt;
    if (frameMs > 120) return false; // a stall (load, tab switch), not a rate
    this.slow = frameMs > SLOW_MS ? this.slow + dt : Math.max(0, this.slow - dt * 1.5);
    this.fast = frameMs < FAST_MS ? this.fast + dt : Math.max(0, this.fast - dt * 4);
    if (this.slow > 2.5 && this.step < STEPS.length - 1) {
      if (this.sinceRaise < 15) this.patience = Math.min(240, this.patience * 2);
      this.step++;
      this.slow = this.fast = 0;
      return true;
    }
    if (this.fast > this.patience && this.step > 0) {
      this.step--;
      this.slow = this.fast = 0;
      this.sinceRaise = 0;
      return true;
    }
    return false;
  }
}
