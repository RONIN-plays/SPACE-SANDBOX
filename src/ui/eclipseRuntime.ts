/** Loaded on demand, so three.js and the position tables stay out of the first download. */
import { Vector3 } from 'three';
import { BODIES } from '@/data/bodies';
import { ephemeris } from '@/sim/ephemeris';
import { find } from './bodies';
import { EclipseWatch } from './eclipse';

export function watch(id: string | null): EclipseWatch | null {
  const b = find(id);
  return b ? new EclipseWatch(b, BODIES, ephemeris, () => new Vector3()) : null;
}
