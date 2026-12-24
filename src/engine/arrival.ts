import { Vector3 } from 'three';
import { smoothstep } from './math';

/** Camera swings this far round from the Sun, so the globe shows a terminator. */
const PHASE = 0.95;
const MIN_OPENING = (17 * Math.PI) / 180;
const MAX_OPENING = (22 * Math.PI) / 180;

const n = new Vector3();
const across = new Vector3();
const side = new Vector3();
const other = new Vector3();

/**
 * Where to view a ringed body from: on the sunlit face of the rings, 17-22 deg above their plane,
 * with the globe partly lit. All vectors are directions from the body.
 * @param from current camera direction; picks the nearer of the two equivalent viewpoints.
 */
export function ringArrival(sun: Vector3, pole: Vector3, from: Vector3, out: Vector3): Vector3 {
  n.copy(pole).normalize();
  const height = sun.dot(n) / sun.length();
  // Within half a degree of equinox both faces are equally dim: stay on the side we come from.
  const lit = Math.abs(height) < 0.009 ? Math.sign(from.dot(n)) || 1 : Math.sign(height);
  // Sunward direction within the ring plane; if the Sun stands over the pole any direction will do.
  across.copy(sun).normalize().addScaledVector(n, -height);
  if (across.lengthSq() < 1e-4) across.copy(from).addScaledVector(n, -from.dot(n));
  if (across.lengthSq() < 1e-8) across.set(1, 0, 0).addScaledVector(n, -n.x);
  across.normalize();
  n.multiplyScalar(lit);
  side.crossVectors(n, across);
  const opening = MAX_OPENING - (MAX_OPENING - MIN_OPENING) * smoothstep(0.3, 0.9, Math.abs(height));
  viewpoint(1, opening, out);
  viewpoint(-1, opening, other);
  return cost(other, from) < cost(out, from) ? out.copy(other) : out;
}

const viewpoint = (sign: number, opening: number, v: Vector3) => v.copy(across).multiplyScalar(Math.cos(PHASE))
  .addScaledVector(side, sign * Math.sin(PHASE)).multiplyScalar(Math.cos(opening)).addScaledVector(n, Math.sin(opening));

/** Prefer the nearer side, but not one straight along the ecliptic pole, where "up" loses meaning. */
const cost = (v: Vector3, from: Vector3) => -v.dot(from) / (from.length() || 1) + (Math.abs(v.y) > 0.93 ? 4 : 0);
