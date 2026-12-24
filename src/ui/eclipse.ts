import type { BodyData, Ephemeris } from '@/contracts/types';

/**
 * full:     the whole target sits inside the occluder's umbra.
 * part:     the target is partly in the umbra, or in the penumbra.
 * crossing: a smaller body's shadow falls on part of a larger one.
 */
export type Shade = 'full' | 'part' | 'crossing' | null;

/** Ignore shadows that never cover this share of the Sun's disc: nobody could see them. */
const MIN_COVER = 0.1;

interface Vec { x: number; y: number; z: number }

/**
 * Shadow cones of a spherical occluder lit by a spherical Sun at the origin. All km.
 * Allocates nothing.
 */
export function shade(target: Vec, targetR: number, occ: Vec, occR: number, sunR: number): Shade {
  const d = Math.sqrt(occ.x * occ.x + occ.y * occ.y + occ.z * occ.z);
  const ux = occ.x / d, uy = occ.y / d, uz = occ.z / d;
  const along = target.x * ux + target.y * uy + target.z * uz;
  const behind = along - d;
  if (behind <= 0) return null; // on the sunward side, so at most it is night there
  const px = target.x - along * ux, py = target.y - along * uy, pz = target.z - along * uz;
  const off = Math.sqrt(px * px + py * py + pz * pz);

  const umbra = occR - (behind * (sunR - occR)) / d; // negative past the umbra's tip
  if (off + targetR <= umbra) return 'full';

  const sunDisc = (behind * sunR) / d; // the Sun's apparent radius, projected at the occluder
  if (occR * occR < MIN_COVER * sunDisc * sunDisc) return null;
  if (occR < targetR) return off < targetR + Math.abs(umbra) ? 'crossing' : null;
  const penumbra = occR + (behind * (sunR + occR)) / d;
  return off - targetR < penumbra ? 'part' : null;
}

const spoken = (b: BodyData) => (b.id === 'moon' ? 'the Moon' : b.name);
const upper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Finds what is eclipsing one body. Build once per selection, then call `text(jd)` freely. */
export class EclipseWatch {
  private occluders: BodyData[];
  private sun: BodyData | undefined;
  private t: Vec3;
  private o: Vec3;

  constructor(private body: BodyData, bodies: readonly BodyData[], private eph: Ephemeris, makeVec: () => Vec3) {
    this.t = makeVec();
    this.o = makeVec();
    this.sun = bodies.find((b) => b.kind === 'star' && b.systemId === body.systemId);
    const parent = bodies.find((b) => b.id === body.parentId);
    this.occluders = body.kind === 'star' ? [] : bodies.filter((b) =>
      b.id !== body.id && b.kind !== 'star' &&
      (b.parentId === body.id || (body.kind === 'moon' && (b === parent || b.parentId === body.parentId))));
  }

  text(jd: number): string {
    if (!this.sun || !this.occluders.length) return '';
    this.eph.systemPosition(this.body.id, jd, this.t);
    let by: BodyData | null = null;
    let best: Shade = null;
    for (let i = 0; i < this.occluders.length; i++) {
      const c = this.occluders[i];
      this.eph.systemPosition(c.id, jd, this.o);
      const s = shade(this.t, this.body.radiusKm, this.o, c.radiusKm, this.sun.radiusKm);
      if (s === 'full') { by = c; best = s; break; }
      if (s && !best) { by = c; best = s; }
    }
    if (!by) return '';
    const whose = `${spoken(by)}\u2019s shadow`;
    if (best === 'full') return `In ${whose}`;
    if (best === 'part') return `Partly in ${whose}`;
    return `${upper(whose)} is crossing ${spoken(this.body)}`;
  }
}
type Vec3 = Parameters<Ephemeris['systemPosition']>[2];
