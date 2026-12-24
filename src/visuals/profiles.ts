import type { BodyData } from '@/contracts/types';

type RGB = [number, number, number];

/** Heights in km, optical depths are vertical, per RGB channel. */
export interface AtmosphereProfile {
  topKm: number;
  scaleRKm: number; tauR: RGB; tauAbs: RGB;
  scaleMKm: number; tauM: RGB; tauMAbs: RGB;
  g: number; multi: number;
}

export interface SurfaceProfile {
  look: 'rocky' | 'earth' | 'cloudy';
  atmosphere?: AtmosphereProfile;
  /** Per-body exposure trim. */
  gain: number;
  /** Relief read from map brightness when no normal map exists. An illustration, not topography. */
  bump: number;
  /** 0..1 strength of invented close-range relief. */
  detail: number;
  craters: number;
  /** Pulls the map towards the body's colour where thick haze hides it. */
  veil: number;
  veilColor?: RGB;
  /**
   * Colour grade for the map: saturation, then a gain. The USGS moon maps are greyscale mosaics and
   * several colour maps are contrast-stretched; this brings them near published natural colour.
   */
  /** A uv (v up) inside the flat tone that fills never-imaged areas of this map. */
  gapAt?: [number, number];
  saturation: number;
  tint: RGB;
  /** Procedural surface parameters, used only without a map. */
  proc: { craters: number; contrast: number; relief: number; lines: number };
  /** Axis radii (+X, +Y, +Z) km for irregular moons. */
  axesKm?: RGB;
}

const NONE: RGB = [0, 0, 0];

/**
 * Scale heights: NSSDCA planetary fact sheets. Optical depths are visual approximations in the range
 * of published values, tuned by eye against spacecraft photographs; they are not a climate model.
 */
const ATMOSPHERES: Record<string, AtmosphereProfile> = {
  earth: { topKm: 100, scaleRKm: 8.5, tauR: [0.043, 0.1, 0.245], tauAbs: [0.018, 0.03, 0.003], scaleMKm: 1.6, tauM: [0.05, 0.05, 0.05], tauMAbs: [0.004, 0.004, 0.004], g: 0.76, multi: 0.15 },
  venus: { topKm: 45, scaleRKm: 5, tauR: [0.01, 0.02, 0.04], tauAbs: NONE, scaleMKm: 4.5, tauM: [0.22, 0.21, 0.17], tauMAbs: [0, 0.01, 0.04], g: 0.65, multi: 0.5 },
  mars: { topKm: 90, scaleRKm: 11, tauR: [0.001, 0.002, 0.006], tauAbs: NONE, scaleMKm: 11, tauM: [0.17, 0.145, 0.11], tauMAbs: [0.005, 0.03, 0.07], g: 0.66, multi: 0.4 },
  titan: { topKm: 520, scaleRKm: 75, tauR: [0.01, 0.022, 0.06], tauAbs: NONE, scaleMKm: 45, tauM: [0.95, 0.52, 0.13], tauMAbs: [0.05, 0.35, 0.7], g: 0.55, multi: 0.8 },
  jupiter: { topKm: 220, scaleRKm: 27, tauR: [0.02, 0.045, 0.1], tauAbs: [0, 0, 0.02], scaleMKm: 27, tauM: [0.05, 0.045, 0.035], tauMAbs: [0, 0.01, 0.02], g: 0.6, multi: 0.4 },
  saturn: { topKm: 420, scaleRKm: 59.5, tauR: [0.015, 0.03, 0.07], tauAbs: [0, 0, 0.02], scaleMKm: 59.5, tauM: [0.08, 0.075, 0.055], tauMAbs: [0, 0.01, 0.03], g: 0.6, multi: 0.4 },
  uranus: { topKm: 220, scaleRKm: 27.7, tauR: [0.03, 0.07, 0.13], tauAbs: [0.03, 0.005, 0], scaleMKm: 27.7, tauM: [0.03, 0.04, 0.04], tauMAbs: [0.02, 0, 0], g: 0.5, multi: 0.4 },
  neptune: { topKm: 160, scaleRKm: 19.5, tauR: [0.025, 0.07, 0.15], tauAbs: [0.04, 0.008, 0], scaleMKm: 19.5, tauM: [0.025, 0.035, 0.04], tauMAbs: [0.02, 0, 0], g: 0.5, multi: 0.4 },
  triton: { topKm: 60, scaleRKm: 14, tauR: [0.0008, 0.001, 0.0015], tauAbs: NONE, scaleMKm: 10, tauM: [0.003, 0.003, 0.003], tauMAbs: NONE, g: 0.6, multi: 0 },
  pluto: { topKm: 260, scaleRKm: 50, tauR: [0.0004, 0.0008, 0.0016], tauAbs: NONE, scaleMKm: 40, tauM: [0.004, 0.005, 0.007], tauMAbs: NONE, g: 0.72, multi: 0 },
};

const BASE: SurfaceProfile = {
  look: 'rocky', gain: 1, bump: 0.5, detail: 1, craters: 0.6, veil: 0, saturation: 1, tint: [1, 1, 1],
  proc: { craters: 0.6, contrast: 0.35, relief: 1, lines: 0 },
};

const OVERRIDES: Record<string, Partial<SurfaceProfile>> = {
  mercury: { tint: [1.0, 0.96, 0.9], bump: 0.7, craters: 0.7 },
  venus: { look: 'cloudy', veil: 0.55, veilColor: [0.80, 0.72, 0.56], detail: 0.5 },
  earth: { look: 'earth', bump: 0.35, detail: 1, craters: 0 },
  moon: { saturation: 0.5, tint: [0.62, 0.61, 0.59], bump: 0.8, craters: 0.8 },
  mars: { gain: 1.2, saturation: 0.62, tint: [0.95, 1.18, 0.95], bump: 0.5, craters: 0.25, detail: 0.8 },
  // Triaxial radii: NSSDCA Mars fact sheet (subplanetary, polar, along-orbit).
  phobos: { tint: [0.62, 0.55, 0.49], axesKm: [13.0, 9.1, 11.4], bump: 0.4, craters: 0.8, gain: 0.8 },
  deimos: { tint: [0.72, 0.64, 0.56], axesKm: [7.8, 5.1, 6.0], bump: 0.3, craters: 0.3, detail: 0.6, gain: 0.85 },
  jupiter: { saturation: 0.72, tint: [1.06, 0.98, 0.86], look: 'cloudy', proc: { craters: 0, contrast: 0.55, relief: 0, lines: 0 } },
  saturn: { saturation: 0.85, tint: [1.0, 0.95, 0.85], look: 'cloudy', proc: { craters: 0, contrast: 0.22, relief: 0, lines: 0 } },
  // Neptune's true colour is a pale blue only slightly deeper than Uranus (Irwin et al. 2024, MNRAS);
  // the map is the familiar over-saturated Voyager stretch.
  uranus: { saturation: 0.8, tint: [0.88, 0.95, 0.95], look: 'cloudy', detail: 0.25, proc: { craters: 0, contrast: 0.03, relief: 0, lines: 0 } }, neptune: { veil: 0.6, veilColor: [0.265, 0.545, 0.71], saturation: 0.12, tint: [3.0, 5.85, 5.7], look: 'cloudy', detail: 0.4, proc: { craters: 0, contrast: 0.12, relief: 0, lines: 0 } },
  io: { saturation: 0.6, tint: [1.0, 0.87, 0.70], craters: 0, bump: 0.3, proc: { craters: 0, contrast: 0.7, relief: 0.6, lines: 0 } },
  europa: { tint: [1.75, 1.6, 1.38], craters: 0.05, bump: 0.35, proc: { craters: 0.05, contrast: 0.25, relief: 0.4, lines: 1 } },
  ganymede: { tint: [1.75, 1.62, 1.45], craters: 0.5, proc: { craters: 0.5, contrast: 0.5, relief: 0.7, lines: 0.5 } },
  callisto: { tint: [1.6, 1.42, 1.22], craters: 0.8, proc: { craters: 0.9, contrast: 0.5, relief: 0.8, lines: 0 } },
  // Titan's surface is invisible to the eye: the ball shown is the haze, not the ground.
  titan: { look: 'cloudy', veil: 0.96, veilColor: [0.80, 0.40, 0.085], detail: 0 },
  enceladus: { tint: [2.9, 2.95, 3.0], craters: 0.25, proc: { craters: 0.3, contrast: 0.08, relief: 0.6, lines: 0.7 } },
  mimas: { tint: [1.75, 1.75, 1.75], proc: { craters: 0.95, contrast: 0.12, relief: 1.2, lines: 0 } },
  tethys: { tint: [2.4, 2.4, 2.35], proc: { craters: 0.85, contrast: 0.12, relief: 1, lines: 0.1 } },
  dione: { tint: [1.9, 1.88, 1.82], proc: { craters: 0.7, contrast: 0.25, relief: 0.9, lines: 0.35 } },
  rhea: { tint: [1.9, 1.86, 1.78], proc: { craters: 0.9, contrast: 0.2, relief: 1, lines: 0.1 } },
  iapetus: { tint: [1.15, 1.05, 0.92], proc: { craters: 0.8, contrast: 0.3, relief: 1.1, lines: 0 } },
  miranda: { proc: { craters: 0.5, contrast: 0.25, relief: 1.3, lines: 0.6 } },
  ariel: { proc: { craters: 0.5, contrast: 0.25, relief: 1, lines: 0.6 } },
  umbriel: { proc: { craters: 0.85, contrast: 0.2, relief: 0.9, lines: 0 } },
  titania: { proc: { craters: 0.65, contrast: 0.22, relief: 0.9, lines: 0.35 } },
  oberon: { proc: { craters: 0.8, contrast: 0.28, relief: 0.9, lines: 0.15 } },
  triton: { gapAt: [0.5, 0.95], saturation: 0.1, tint: [1.12, 1.0, 0.93], craters: 0.05, bump: 0.4, proc: { craters: 0.1, contrast: 0.3, relief: 0.6, lines: 0.3 } },
  pluto: { gapAt: [0.5, 0.05], tint: [1.75, 1.45, 1.15], craters: 0.25, proc: { craters: 0.35, contrast: 0.6, relief: 0.8, lines: 0 } },
  charon: { gapAt: [0.5, 0.05], tint: [1.05, 1.0, 0.96], craters: 0.4, proc: { craters: 0.5, contrast: 0.25, relief: 0.9, lines: 0.2 } },
};

export function profileFor(body: BodyData): SurfaceProfile {
  return { ...BASE, ...OVERRIDES[body.id], atmosphere: ATMOSPHERES[body.id] };
}

/** Stable 0..1 values from a body id. */
export function seeded(id: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822519) + 0x6d2b79f5 | 0;
    return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
  };
}
