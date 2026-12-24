/** Pure, allocation-free camera math. No three.js, so it is trivially testable. */

export const AU_KM = 149597870.7;
export const TAU = Math.PI * 2;

export const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smoothstep = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
/** C2-continuous ease in/out: zero velocity and acceleration at both ends. */
export const smootherstep = (t: number) => {
  const x = clamp(t, 0, 1);
  return x * x * x * (x * (x * 6 - 15) + 10);
};
/** Frame-rate independent exponential approach factor. */
export const damp = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);
/** Wrap to (-PI, PI]. */
export const wrapAngle = (a: number) => {
  const r = a - TAU * Math.round(a / TAU);
  return r <= -Math.PI ? r + TAU : r;
};
/** The representation of angle `a` closest to `ref`; keeps a moving blend target from flipping sides. */
export const unwrapNear = (a: number, ref: number) => a + TAU * Math.round((ref - a) / TAU);

// --- Zoom -----------------------------------------------------------------

export const MIN_ALTITUDE_RADII = 0.001;
export const MAX_DISTANCE_KM = 120 * AU_KM;

/**
 * Zoom acts on ln(altitude), so one wheel notch always changes the height above the surface by the
 * same percentage, whether that is 10 km or 10 AU.
 */
export const clampLnAltitude = (lnAlt: number, radiusKm: number, maxDistanceKm = MAX_DISTANCE_KM) =>
  clamp(lnAlt, Math.log(radiusKm * MIN_ALTITUDE_RADII), Math.log(maxDistanceKm - radiusKm));

export const zoomLnAltitude = (lnAlt: number, amount: number, radiusKm: number, maxDistanceKm = MAX_DISTANCE_KM) =>
  clampLnAltitude(lnAlt + amount, radiusKm, maxDistanceKm);

export const distanceFromLnAltitude = (lnAlt: number, radiusKm: number) => radiusKm + Math.exp(lnAlt);

/** Distance at which a sphere's disc spans `fraction` of the given (half) field of view. */
export const framingDistance = (radiusKm: number, tanHalfFov: number, fraction: number) => {
  const t = tanHalfFov * fraction;
  return (radiusKm * Math.sqrt(1 + t * t)) / t;
};

/** Radians of orbit per CSS px. Near the ground it slows so the surface tracks the pointer. */
export const orbitSensitivity = (altitudeKm: number, radiusKm: number, tanHalfFov: number, viewHeight: number) => {
  const surface = (2 * tanHalfFov * altitudeKm) / viewHeight / radiusKm;
  return Math.min(surface, Math.PI / viewHeight);
};

/**
 * Change in ln(altitude) when the focused body's displayed radius goes from `from` to `to`.
 * Within 8 radii the framing is kept; from farther away the camera stays put unless the grown body
 * would swallow it. `undo` restores the view held before enlarging if the user has not zoomed since.
 */
export function resizeShift(lnAlt: number, from: number, to: number, undo: { from: number; to: number } | null) {
  if (undo && Math.abs(lnAlt - undo.to) < 0.5) return undo.from - undo.to;
  const ratio = Math.exp(lnAlt) / from;
  if (to >= from) return Math.max(0, Math.log(Math.min(ratio, 8) * to) - lnAlt);
  return Math.log(to / from) * (1 - smoothstep(8, 14, ratio));
}

// --- Flight ---------------------------------------------------------------

export type FlightMode = 'between' | 'fromSource' | 'toTarget';

/** Choose which body anchors the logarithmic travel. All arguments in km. */
export function flightMode(sourceDist: number, targetDist: number, separation: number): FlightMode {
  if (!(separation > 0)) return 'toTarget';
  if (sourceDist / separation >= 0.5) return 'toTarget';
  return targetDist / separation >= 0.5 ? 'fromSource' : 'between';
}

const logit = (u: number) => Math.log(u / (1 - u));

/**
 * Fraction of the way from source centre to target centre. Interpolates ln(distance to source) minus
 * ln(distance to target), so departure and arrival both look like constant-rate zooms.
 */
export function flightFraction(sourceDist: number, targetDist: number, separation: number, e: number) {
  const a = clamp(sourceDist / separation, 1e-12, 0.5);
  const b = clamp(targetDist / separation, 1e-12, 0.5);
  const la = logit(a);
  const lb = -logit(b); // logit(1-b), without losing b to rounding
  return 1 / (1 + Math.exp(-lerp(la, lb, e)));
}
/** 1 - flightFraction, computed without cancellation near arrival. */
export function flightRemaining(sourceDist: number, targetDist: number, separation: number, e: number) {
  return flightFraction(targetDist, sourceDist, separation, 1 - e);
}

export const logLerp = (a: number, b: number, t: number) => Math.exp(lerp(Math.log(a), Math.log(b), t));

/** 2.5-5 s, growing with how many e-foldings of distance are crossed. */
export function flightDuration(sourceDist: number, targetDist: number, separation: number) {
  const mode = flightMode(sourceDist, targetDist, separation);
  const folds = mode === 'between'
    ? Math.log(separation / sourceDist) + Math.log(separation / targetDist)
    : Math.abs(Math.log(Math.max(separation, mode === 'toTarget' ? sourceDist : targetDist)
      / (mode === 'toTarget' ? targetDist : sourceDist)));
  return 2.5 + 2.5 * clamp(folds / 18, 0, 1);
}

/**
 * Smooth, C1 keep-out: returns a distance >= minDist, equal to `dist` beyond 2*minDist.
 */
export const softKeepOut = (dist: number, minDist: number) =>
  dist >= 2 * minDist ? dist : minDist + (dist * dist) / (4 * minDist);
