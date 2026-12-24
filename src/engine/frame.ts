import { Quaternion, Vector3 } from 'three';
import type { BodyData, BodyVisual, Ephemeris, Occluder, VisualContext } from '@/contracts/types';
import type { WebGLRenderer } from 'three';
import { smoothstep } from './math';
import { maxRadius, ringExtent, solveEnlarge } from './enlarge';

const MAX_OCCLUDERS = 4;

/** Everything the engine knows about one body this frame. Allocated once. */
export class BodyState {
  readonly children: BodyState[] = [];
  parent: BodyState | null = null;
  /** True position relative to the parent / system root, km. */
  readonly local = new Vector3();
  readonly truePos = new Vector3();
  /** Displayed position relative to the root (differs from truePos only for enlarged moons). */
  readonly pos = new Vector3();
  /** Displayed position relative to the camera, km. */
  readonly rel = new Vector3();
  dist = 1;
  readonly maxRadius: number;
  readonly ringExtent: number;
  readonly fullRadiusScale: number;
  readonly fullDistanceScale: number;
  scale = 1;
  distScale = 1;
  /** Displayed radius, km. */
  radius = 1;
  // Screen space, CSS px.
  x = 0; y = 0;
  ndcX = 0; ndcY = 0;
  screenRadius = 0;
  onScreen = false;
  occluded = false;
  /** 0..1: is this body's system close enough for it to matter? Always 1 for non-moons. */
  presence = 1;
  /** Lower is more important. */
  readonly rank: number;

  visual: BodyVisual | null = null;
  readonly ctx: VisualContext;
  readonly occluderPool: Occluder[] = [];

  constructor(readonly data: BodyData, enlarge: { radiusScale: number; distanceScale: number }, renderer: WebGLRenderer) {
    this.maxRadius = maxRadius(data);
    this.ringExtent = ringExtent(data);
    this.fullRadiusScale = enlarge.radiusScale;
    this.fullDistanceScale = enlarge.distanceScale;
    this.radius = this.maxRadius;
    this.rank = data.parentId === null ? 0 : data.kind === 'planet' ? 1 : data.kind === 'moon' ? 3 : 2;
    for (let i = 0; i < MAX_OCCLUDERS; i++) this.occluderPool.push({ position: new Vector3(), radiusKm: 0 });
    this.ctx = {
      renderer, time: 0, jd: 0, sunDirection: new Vector3(0, 0, 1), sunDistanceKm: 1,
      cameraPosition: new Vector3(), screenRadiusPx: 0, displayScale: 1, occluders: [],
    };
  }
  get id() { return this.data.id; }
  get isMoon() { return this.data.kind === 'moon'; }
}

export interface Projection {
  /** Camera orientation, inverse. */
  invQuat: Quaternion;
  tanHalfFov: number;
  aspect: number;
  width: number;
  height: number;
}

const v = new Vector3();
const c = new Vector3();
const bestMetric = new Float64Array(MAX_OCCLUDERS);

/**
 * One star system in its own float64 frame, root body at the origin. Later systems are further
 * instances of this class with another systemId; nothing in here assumes the Sun.
 */
export class SystemFrame {
  /** Parents always precede their children. */
  readonly bodies: BodyState[] = [];
  readonly byId = new Map<string, BodyState>();
  readonly root: BodyState;
  /** Largest semi-major axis around the root, km. */
  readonly extentKm: number;

  constructor(readonly systemId: string, all: readonly BodyData[], private ephemeris: Ephemeris, renderer: WebGLRenderer) {
    const mine = all.filter((b) => b.systemId === systemId);
    const table = solveEnlarge(mine);
    const add = (b: BodyData, parent: BodyState | null) => {
      const s = new BodyState(b, table.get(b.id) ?? { radiusScale: 1, distanceScale: 1 }, renderer);
      s.parent = parent;
      parent?.children.push(s);
      this.bodies.push(s);
      this.byId.set(b.id, s);
      for (const k of mine) if (k.parentId === b.id) add(k, s);
    };
    const root = mine.find((b) => b.parentId === null);
    if (!root) throw new Error(`System "${systemId}" has no root body`);
    add(root, null);
    this.root = this.bodies[0];
    this.extentKm = Math.max(this.root.maxRadius * 10, ...this.root.children.map((b) => b.data.semiMajorAxisKm ?? 0));
  }

  /**
   * How to frame the whole system: look from the side where the outermost orbit comes closest, so
   * its far swing recedes instead of running out of the picture.
   */
  overviewGeometry(jd: number) {
    const outer = this.root.children.reduce<BodyState | null>(
      (m, b) => (!m || (b.data.semiMajorAxisKm ?? 0) > (m.data.semiMajorAxisKm ?? 0) ? b : m), null);
    if (!outer) return { azimuth: 0, near: this.extentKm, side: this.extentKm };
    const path = this.ephemeris.orbitPath(outer.id, jd, 256);
    let far = 0; let azimuth = 0; let least = Infinity;
    for (let i = 0; i < path.length; i += 3) {
      const r = Math.hypot(path[i], path[i + 1], path[i + 2]);
      if (r > far) { far = r; azimuth = Math.atan2(-path[i], -path[i + 2]); }
      least = Math.min(least, r);
    }
    let near = least;
    for (const b of this.root.children) if (b !== outer) near = Math.max(near, (b.data.semiMajorAxisKm ?? 0) * (1 + (b.data.eccentricity ?? 0)));
    return { azimuth, near, side: Math.max(near, Math.sqrt(far * least)) };
  }

  /** @param enlarge 0 = true scale, 1 = fully enlarged; both scales grow geometrically between. */
  updatePositions(jd: number, enlarge: number) {
    for (let i = 0; i < this.bodies.length; i++) {
      const b = this.bodies[i];
      b.scale = enlarge === 0 ? 1 : Math.pow(b.fullRadiusScale, enlarge);
      b.distScale = enlarge === 0 ? 1 : Math.pow(b.fullDistanceScale, enlarge);
      b.radius = b.maxRadius * b.scale;
      if (!b.parent) { b.local.set(0, 0, 0); b.truePos.set(0, 0, 0); b.pos.set(0, 0, 0); continue; }
      this.ephemeris.localPosition(b.data.id, jd, b.local);
      b.truePos.copy(b.parent.truePos).add(b.local);
      b.pos.copy(b.parent.pos).addScaledVector(b.local, b.distScale);
    }
  }

  /** Camera-relative positions (float64 subtraction), screen projection and mutual occlusion. */
  project(cameraPos: Vector3, p: Projection) {
    const focalPx = p.height / 2 / p.tanHalfFov;
    for (let i = 0; i < this.bodies.length; i++) {
      const b = this.bodies[i];
      b.rel.subVectors(b.pos, cameraPos);
      b.dist = b.rel.length();
      const R = b.radius;
      b.screenRadius = b.dist > R * 1.0001 ? (R / Math.sqrt(b.dist * b.dist - R * R)) * focalPx : 1e5;
      v.copy(b.rel).applyQuaternion(p.invQuat);
      const depth = -v.z;
      if (depth > 0) {
        b.ndcX = v.x / (depth * p.tanHalfFov * p.aspect);
        b.ndcY = v.y / (depth * p.tanHalfFov);
        b.x = (b.ndcX * 0.5 + 0.5) * p.width;
        b.y = (0.5 - b.ndcY * 0.5) * p.height;
        b.onScreen = Math.abs(b.ndcX) < 1.1 && Math.abs(b.ndcY) < 1.1;
      } else {
        b.onScreen = false;
        b.x = b.y = -1e6;
        b.ndcX = b.ndcY = -1e3;
      }
      if (b.isMoon && b.parent) {
        const orbitPx = ((b.data.semiMajorAxisKm ?? 0) * b.distScale / Math.max(b.dist, 1)) * focalPx;
        b.presence = smoothstep(26, 70, orbitPx);
      }
    }
    for (let i = 0; i < this.bodies.length; i++) {
      const b = this.bodies[i];
      b.occluded = false;
      for (let j = 0; j < this.bodies.length; j++) {
        const a = this.bodies[j];
        if (a === b || a.screenRadius < 1.5 || a.dist >= b.dist) continue;
        const cos = a.rel.dot(b.rel) / (a.dist * b.dist);
        if (cos <= 0) continue;
        const sinA = Math.min(1, a.radius / a.dist);
        if (1 - cos * cos < sinA * sinA) { b.occluded = true; break; }
      }
    }
  }

  /** Visible fraction of the root star, softened at a planet's limb. */
  starVisibility(focalPx: number) {
    const s = this.root;
    let vis = 1;
    const rs = Math.max(Math.asin(Math.min(1, s.radius / s.dist)), 1.5 / focalPx);
    for (let j = 1; j < this.bodies.length; j++) {
      const a = this.bodies[j];
      if (a.screenRadius < 1.5 || a.dist >= s.dist) continue;
      v.copy(a.rel).divideScalar(a.dist);
      c.copy(s.rel).divideScalar(s.dist);
      const sep = 2 * Math.asin(Math.min(1, v.distanceTo(c) / 2));
      const ra = Math.asin(Math.min(1, a.radius / a.dist));
      const covered = 1 - smoothstep(ra - rs, ra + rs, sep);
      // A body smaller than the star can only hide its own share of the disc.
      vis = Math.min(vis, 1 - covered * Math.min(1, (ra * ra) / (rs * rs)));
    }
    return vis;
  }

  /** Fill the body's VisualContext. Lighting geometry is always the true-scale one. */
  fillContext(b: BodyState, time: number, jd: number) {
    const ctx = b.ctx;
    ctx.time = time;
    ctx.jd = jd;
    ctx.displayScale = b.scale;
    ctx.screenRadiusPx = b.screenRadius;
    ctx.cameraPosition.copy(b.rel).multiplyScalar(-1 / b.scale);
    if (!b.parent) {
      ctx.sunDistanceKm = 0;
      ctx.occluders.length = 0;
      return;
    }
    ctx.sunDistanceKm = b.truePos.length();
    ctx.sunDirection.copy(b.truePos).multiplyScalar(-1 / ctx.sunDistanceKm);
    this.fillOccluders(b);
  }

  /** The up to 4 family members whose shadow cone comes nearest to this body. */
  private fillOccluders(b: BodyState) {
    const ctx = b.ctx;
    const sunAngle = this.root.maxRadius / ctx.sunDistanceKm;
    this.found = 0;
    if (b.parent && b.parent !== this.root) {
      this.consider(b, b.parent, sunAngle);
      const siblings = b.parent.children;
      for (let i = 0; i < siblings.length; i++) if (siblings[i] !== b) this.consider(b, siblings[i], sunAngle);
    }
    for (let i = 0; i < b.children.length; i++) this.consider(b, b.children[i], sunAngle);
    while (ctx.occluders.length > this.found) ctx.occluders.pop();
    while (ctx.occluders.length < this.found) ctx.occluders.push(b.occluderPool[ctx.occluders.length]);
  }

  private found = 0;

  /** Insertion sort into the body's fixed pool, nearest shadow first. */
  private consider(b: BodyState, o: BodyState, sunAngle: number) {
    c.subVectors(o.truePos, b.truePos);
    const d = c.length();
    const along = c.dot(b.ctx.sunDirection);
    if (along <= 0) return;
    // Angle between shadow axis and the body, beyond what the three discs can bridge.
    const sep = Math.asin(Math.min(1, Math.sqrt(Math.max(0, d * d - along * along)) / d));
    const metric = sep - (sunAngle + (o.maxRadius + b.maxRadius) / d);
    if (metric > 0.05) return;
    const pool = b.occluderPool;
    let at: number;
    if (this.found < MAX_OCCLUDERS) at = this.found++;
    else if (metric < bestMetric[MAX_OCCLUDERS - 1]) at = MAX_OCCLUDERS - 1;
    else return;
    while (at > 0 && bestMetric[at - 1] > metric) {
      bestMetric[at] = bestMetric[at - 1];
      pool[at].position.copy(pool[at - 1].position);
      pool[at].radiusKm = pool[at - 1].radiusKm;
      at--;
    }
    bestMetric[at] = metric;
    pool[at].position.copy(c);
    pool[at].radiusKm = o.data.radiusKm;
  }
}
