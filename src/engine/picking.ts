import type { BodyState } from './frame';

export const MIN_HIT_PX = 14;

/** Is this body something the user can currently see, as a disc or a marker? */
export const isVisible = (b: BodyState, forcedId: string | null) =>
  b.onScreen && !b.occluded && (b.presence > 0.15 || b.screenRadius > 2 || b.id === forcedId);

/**
 * Screen-space pick. Small things only need the pointer within 14 px; inside a large disc the
 * small body in front still wins. Importance breaks near-ties in crowded views.
 */
export function pick(bodies: readonly BodyState[], x: number, y: number, selectedId: string | null, minHit = MIN_HIT_PX) {
  let best: BodyState | null = null;
  let bestScore = Infinity;
  for (let i = 0; i < bodies.length; i++) {
    const b = bodies[i];
    // The enclosing disc of a body being skimmed may be centred off screen, but is still pickable.
    const big = b.screenRadius > minHit;
    if (!isVisible(b, selectedId) && !(big && !b.occluded && b.x > -1e5)) continue;
    const d = Math.hypot(b.x - x, b.y - y);
    if (d > Math.max(minHit, b.screenRadius)) continue;
    const score = (big ? Math.min(d, minHit * 0.8) : d) + b.rank * 3;
    if (score < bestScore) { bestScore = score; best = b; }
  }
  return best;
}
