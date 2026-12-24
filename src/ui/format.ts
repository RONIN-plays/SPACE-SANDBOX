/** Everything here turns simulation numbers into words a person can read. */
import type { BodyData } from '@/contracts/types';

export const AU_KM = 149_597_870.7; // IAU 2012 Resolution B2
export const C_KM_S = 299_792.458; // SI definition of the metre
const G = 6.6743e-11; // CODATA 2018
const EARTH_G = 9.80665; // standard gravity, m/s²

/** n significant figures, grouped, never in exponent form, no trailing zeros. */
export function sig(n: number, digits = 3): string {
  if (!isFinite(n)) return '';
  if (n === 0) return '0';
  const mag = Math.floor(Math.log10(Math.abs(n)));
  return new Intl.NumberFormat('en-GB', {
    maximumFractionDigits: Math.min(20, Math.max(0, digits - 1 - mag)),
    maximumSignificantDigits: Math.max(digits, mag + 1),
  }).format(n);
}

const fixed = (n: number, d: number) =>
  n.toLocaleString('en-GB', { minimumFractionDigits: d, maximumFractionDigits: d });

/** Rounded to n figures, so big ratios don't claim false precision. */
const round = (n: number, digits = 3) => sig(Number(n.toPrecision(digits)), digits);

/** Three figures with a constant decimal count per range, so ticking digits don't change width. */
function steady(n: number): string {
  return n >= 100 ? fixed(n, 0) : n >= 10 ? fixed(n, 1) : fixed(n, 2);
}

export interface Reading { value: string; unit: string }

/** Live distance: m, km, million km, then AU. */
export function distance(km: number): Reading {
  if (km < 0) km = 0;
  if (km < 1) return { value: fixed(km * 1000, 0), unit: km * 1000 < 1.5 && km * 1000 >= 0.5 ? 'metre' : 'metres' };
  if (km < 10) return { value: fixed(km, 2), unit: 'km' };
  if (km < 999_500) {
    // Round to 4 figures so the last digits are not a blur.
    const step = Math.max(1, 10 ** (Math.floor(Math.log10(km)) - 3));
    return { value: fixed(Math.round(km / step) * step, 0), unit: 'km' };
  }
  if (km < AU_KM * 0.5) return { value: steady(km / 1e6), unit: 'million km' };
  return { value: steady(km / AU_KM), unit: 'AU' };
}

export function duration(seconds: number): string {
  const p = (v: string, u: string) => `${v} ${u}${v === '1' ? '' : 's'}`;
  if (seconds < 0.001) return 'under a millisecond';
  if (seconds < 0.1) return `${sig(seconds * 1000, 2)} milliseconds`;
  if (seconds < 1) return `${sig(seconds, 2)} seconds`;
  if (seconds < 60) return `${fixed(seconds, 1)} seconds`;
  if (seconds < 3600) return `${p(fixed(Math.floor(seconds / 60), 0), 'minute')} ${p(fixed(Math.floor(seconds % 60), 0), 'second')}`;
  return `${p(fixed(Math.floor(seconds / 3600), 0), 'hour')} ${p(fixed(Math.floor((seconds % 3600) / 60), 0), 'minute')}`;
}

export const lightTime = (km: number) => duration(km / C_KM_S);

export interface Lengths { earthWidth: number; moonDistance: number }

const times = (r: number, rest: string) => {
  const n = sig(r, 2);
  return n === '1' ? `About ${rest}` : `${n} times ${rest}`;
};

/** The same distance, measured in something a person can picture. */
export function feel(km: number, l: Lengths): string {
  if (km < 8.849) return `${sig((km / 8.849) * 100, 2)}% of the height of Everest`;
  if (km < 400) return `${sig(km / 8.849, 2)} times the height of Everest`;
  if (km < l.earthWidth) return `${sig((km / l.earthWidth) * 100, 2)}% of the width of Earth`;
  if (km < l.moonDistance) return `${sig(km / l.earthWidth, 2)} Earths, side by side`;
  if (km < AU_KM * 0.5) return times(km / l.moonDistance, 'as far as the Moon is from Earth');
  return times(km / AU_KM, 'as far as the Sun is from Earth');
}

/** Plain-word day/hour lengths. */
export function span(days: number): string {
  const d = Math.abs(days);
  if (d < 2) {
    const mins = Math.round(d * 1440);
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m ? `${h} h ${m} min` : `${h} hours`;
  }
  if (d < 1000) return `${sig(d, d < 100 ? 3 : 4)} Earth days`;
  return `${sig(d / 365.25, 3)} Earth years`;
}

/** Mean time from one sunrise to the next, in days. Null where it has no meaning. */
export function solarDay(b: BodyData, parent: BodyData | undefined): number | null {
  if (b.kind === 'star' || !b.rotationHours) return null;
  const yearDays = b.kind === 'moon' ? parent?.orbitalPeriodDays : b.orbitalPeriodDays;
  if (!yearDays) return null;
  const rate = 24 / b.rotationHours - 1 / yearDays;
  return Math.abs(rate) < 1e-9 ? null : Math.abs(1 / rate);
}

export function sci(n: number, digits = 3): { m: string; e: number } {
  const e = Math.floor(Math.log10(n));
  return { m: (n / 10 ** e).toFixed(digits - 1), e };
}

export const gravity = (b: BodyData) => (G * b.massKg) / (b.radiusKm * 1000) ** 2;
export const gravityVsEarth = (b: BodyData) => gravity(b) / EARTH_G;

/** "11.2 times", "27% of", for sentences ending in a comparison body. */
export function ratio(r: number): string {
  if (r >= 0.9995 && r <= 1.0005) return 'the same as';
  if (r >= 1) return `${round(r)} times`;
  if (r >= 0.01) return `${sig(r * 100, 2)}% of`;
  return `1/${round(1 / r)} of`;
}

export function celsius(k: number): string {
  const c = k - 273.15;
  const r = Math.abs(c) >= 1000 ? Math.round(c / 10) * 10 : Math.round(c);
  return `${r < 0 ? '\u2212' : ''}${Math.abs(r).toLocaleString('en-GB')} °C`;
}

export function kindPhrase(b: BodyData, parent: BodyData | undefined): string {
  switch (b.kind) {
    case 'star': return 'Star';
    case 'planet': return 'Planet';
    case 'dwarf-planet': return 'Dwarf planet';
    case 'moon': return `Moon of ${parent?.name ?? 'its planet'}`;
    default: return b.kind.replace('-', ' ').replace(/^./, (c) => c.toUpperCase());
  }
}
