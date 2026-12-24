import type { Object3D, Quaternion, Vector3, WebGLRenderer } from 'three';

/** Kinds cover later phases too, so the engine never has to be reshaped. */
export type BodyKind =
  | 'star' | 'planet' | 'dwarf-planet' | 'moon'
  | 'white-dwarf' | 'neutron-star' | 'pulsar' | 'magnetar' | 'black-hole';

export interface RingData { innerKm: number; outerKm: number; texture?: string }

export interface BodyFact { label: string; value: string }

export interface BodyData {
  id: string;
  name: string;
  kind: BodyKind;
  /** Body it orbits; null for the root of a system. */
  parentId: string | null;
  /** Star system / frame this body belongs to. Phase 1: always 'sol'. */
  systemId: string;
  /** Volumetric mean radius, km. */
  radiusKm: number;
  equatorialRadiusKm: number;
  polarRadiusKm: number;
  massKg: number;
  /** Sidereal, hours; negative = retrograde. */
  rotationHours: number;
  axialTiltDeg: number;
  /** Sidereal orbital period, days. Null for the system root. */
  orbitalPeriodDays: number | null;
  semiMajorAxisKm: number | null;
  eccentricity: number | null;
  meanTempK: number;
  /** CSS colour for the marker, label and orbit line. */
  color: string;
  /** Paths under /public, e.g. '/textures/earth_day.jpg'. Omit if none exists. */
  textures: { map?: string; night?: string; clouds?: string; normal?: string; specular?: string };
  rings?: RingData;
  /** One or two plain, accurate sentences. */
  summary: string;
  facts: BodyFact[];
  /** Where the physical numbers came from. */
  source: string;
}

/**
 * All sim-space vectors: kilometres, float64, J2000 ecliptic orientation, in RENDER AXES:
 *   render.x = ecl.x,  render.y = ecl.z (ecliptic north),  render.z = -ecl.y
 * jd is Julian Date, TDB.
 */
export interface Ephemeris {
  /** Position relative to the parent body. */
  localPosition(id: string, jd: number, out: Vector3): Vector3;
  /** Position relative to the system root (the Sun for 'sol'). */
  systemPosition(id: string, jd: number, out: Vector3): Vector3;
  /** Body-fixed -> render axes. Body-fixed: +Y = north pole, +X = prime meridian. */
  orientation(id: string, jd: number, out: Quaternion): Quaternion;
  /** Closed orbit loop relative to the parent, xyz triples, passing near the body at jd. */
  orbitPath(id: string, jd: number, segments: number): Float64Array;
}

export interface Occluder { /** From this body's centre, km. */ position: Vector3; radiusKm: number }

export interface VisualContext {
  renderer: WebGLRenderer;
  /** Real elapsed seconds, for ambient animation. */
  time: number;
  jd: number;
  /** Unit vector body -> its star, render axes. */
  sunDirection: Vector3;
  sunDistanceKm: number;
  /** Camera relative to body centre in UNSCALED body km (already divided by displayScale). */
  cameraPosition: Vector3;
  /** Apparent radius on screen, CSS px. */
  screenRadiusPx: number;
  /** 1 at true scale. */
  displayScale: number;
  /** Up to 4 bodies that may cast a shadow here. */
  occluders: Occluder[];
}

/**
 * object: built in km, origin at body centre. The ENGINE owns object.position,
 * object.quaternion (from Ephemeris.orientation) and object.scale. The visual must only
 * change its children. Visuals must include the three logdepthbuf shader chunks.
 */
export interface BodyVisual {
  object: Object3D;
  update(ctx: VisualContext): void;
  setQuality(q: Quality): void;
  dispose(): void;
}

export interface SkyVisual {
  /** Engine keeps it centred on the camera; it must not write depth. */
  object: Object3D;
  update(time: number, pixelRatio: number): void;
  dispose(): void;
}

export type Quality = 'low' | 'medium' | 'high';

/** What the UI may ask the engine to do. */
export interface EngineApi {
  /** Cinematic flight; also selects the body. */
  flyTo(id: string): void;
  /** Wide view of the whole system. */
  overview(): void;
  setDate(jd: number): void;
  dispose(): void;
}
