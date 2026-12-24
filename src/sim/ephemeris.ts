import { Quaternion, Vector3 } from 'three';
import type { Ephemeris } from '@/contracts/types';
import { getBody } from '@/data/bodies';
import { IAU } from '@/data/iau.gen';
import { MOON_FIT, type MoonFit, type Series } from '@/data/moonfit.gen';
import { TA, TB } from '@/data/moonTerms.gen';
import { OUTER_JD0, OUTER_STATES, OUTER_STEP } from '@/data/outer.gen';
import { PLUTO_JD0, PLUTO_STATES, PLUTO_STEP } from '@/data/pluto.gen';

/*
 * Models
 *  - planets (Earth-Moon barycentre for Earth): JPL "Approximate Positions of the Planets",
 *    Standish table 2a + 2b, 3000 BC to 3000 AD.
 *  - Jupiter to Neptune, 1800-2200: interpolated JPL Horizons states (table 2a is up to 0.3 deg off
 *    for Saturn), blended into the Standish orbits over ten years at each end.
 *  - Moon: Meeus ch. 47 series (truncated ELP2000-82), precessed to the J2000 ecliptic.
 *  - other moons: perturbed-Kepler series fitted to JPL Horizons over 1890-2110 (scripts/fit-moons.py).
 *  - Pluto system barycentre: interpolated JPL Horizons states 1800-2200, two-body outside.
 *  - orientation: IAU WGCCRE 2015 (NAIF pck00011).
 * Internally everything is ecliptic J2000; output is render axes (x, z, -y).
 */

const J2000 = 2451545;
const AU_KM = 149597870.7;
const DEG = Math.PI / 180;
const TWO_PI = 2 * Math.PI;
const GM_SUN = 1.32712440018e11;
const GM_EARTH = 398600.436;
const GM_MOON = 4902.8;
const GM_PLUTO = 869.6;
const GM_CHARON = 106.1;
const MOON_SHARE = GM_MOON / (GM_EARTH + GM_MOON);
const CHARON_SHARE = GM_CHARON / (GM_PLUTO + GM_CHARON);

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
/** Non-finite dates fall back to J2000; absurd ones are limited to about +/- 1 million years. */
const safeJd = (jd: number) => (Number.isFinite(jd) ? clamp(jd, J2000 - 3.6525e8, J2000 + 3.6525e8) : J2000);

/* ------------------------------------------------------------------ planets */

// a (au), e, I, L, long. perihelion, long. node (deg); then the rates per Julian century.
const PLANETS: Record<string, number[]> = {
  mercury: [0.38709843, 0.20563661, 7.00559432, 252.25166724, 77.45771895, 48.33961819,
    0, 0.00002123, -0.00590158, 149472.67486623, 0.15940013, -0.12214182],
  venus: [0.72332102, 0.00676399, 3.39777545, 181.9797085, 131.76755713, 76.67261496,
    -0.00000026, -0.00005107, 0.00043494, 58517.8156026, 0.05679648, -0.27274174],
  earth: [1.00000018, 0.01673163, -0.00054346, 100.46691572, 102.93005885, -5.11260389,
    -0.00000003, -0.00003661, -0.01337178, 35999.37306329, 0.3179526, -0.24123856],
  mars: [1.52371243, 0.09336511, 1.85181869, -4.56813164, -23.91744784, 49.71320984,
    0.00000097, 0.00009149, -0.00724757, 19140.29934243, 0.45223625, -0.26852431],
  jupiter: [5.20248019, 0.0485359, 1.29861416, 34.33479152, 14.27495244, 100.29282654,
    -0.00002864, 0.00018026, -0.00322699, 3034.90371757, 0.18199196, 0.13024619],
  saturn: [9.54149883, 0.05550825, 2.49424102, 50.07571329, 92.86136063, 113.63998702,
    -0.00003065, -0.00032044, 0.00451969, 1222.11494724, 0.54179478, -0.25015002],
  uranus: [19.18797948, 0.0468574, 0.77298127, 314.20276625, 172.43404441, 73.96250215,
    -0.00020455, -0.0000155, -0.00180155, 428.49512595, 0.09266985, 0.05739699],
  neptune: [30.06952752, 0.00895439, 1.7700552, 304.22289287, 46.68158724, 131.78635853,
    0.00006447, 0.00000818, 0.000224, 218.46515314, 0.01009938, -0.00606302],
};
// Table 2b: b, c, s, f
const EXTRA: Record<string, number[]> = {
  jupiter: [-0.00012452, 0.0606406, -0.35635438, 38.35125],
  saturn: [0.00025899, -0.13434469, 0.87320147, 38.35125],
  uranus: [0.00058331, -0.97731848, 0.17689245, 7.67025],
  neptune: [-0.00041348, 0.68346318, -0.10162547, 7.67025],
};

/** Ellipse in the ecliptic frame: semi-axis vectors P (to periapsis) and Q, plus e and E. */
const ell = { a: 0, e: 0, E: 0, px: 0, py: 0, pz: 0, qx: 0, qy: 0, qz: 0 };

function ellipsePoint(E: number, out: Vector3): Vector3 {
  const x = ell.a * (Math.cos(E) - ell.e);
  const y = ell.a * Math.sqrt(1 - ell.e * ell.e) * Math.sin(E);
  return out.set(x * ell.px + y * ell.qx, x * ell.py + y * ell.qy, x * ell.pz + y * ell.qz);
}

function solveKepler(M: number, e: number): number {
  let E = e < 0.8 ? M + e * Math.sin(M) : Math.PI * Math.sign(M || 1);
  for (let i = 0; i < 30; i++) {
    const d = (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
    E -= d;
    if (Math.abs(d) < 1e-12) break;
  }
  return E;
}

function planetElements(id: string, jd: number): void {
  const el = PLANETS[id];
  const T = (jd - J2000) / 36525;
  const Tc = clamp(T, -50, 10); // secular terms frozen outside 3000 BC - 3000 AD
  const a = el[0] + el[6] * Tc;
  const e = clamp(el[1] + el[7] * Tc, 0, 0.9);
  const inc = (el[2] + el[8] * Tc) * DEG;
  const peri = el[4] + el[10] * Tc;
  const node = (el[5] + el[11] * Tc) * DEG;
  let M = el[3] + el[9] * T - peri;
  const x = EXTRA[id];
  if (x) M += x[0] * Tc * Tc + x[1] * Math.cos(x[3] * Tc * DEG) + x[2] * Math.sin(x[3] * Tc * DEG);
  M = (M % 360) * DEG;
  if (M > Math.PI) M -= TWO_PI;
  if (M < -Math.PI) M += TWO_PI;
  const w = peri * DEG - node;
  const cw = Math.cos(w), sw = Math.sin(w), cn = Math.cos(node), sn = Math.sin(node), ci = Math.cos(inc), si = Math.sin(inc);
  ell.a = a * AU_KM;
  ell.e = e;
  ell.E = solveKepler(M, e);
  ell.px = cw * cn - sw * sn * ci;
  ell.py = cw * sn + sw * cn * ci;
  ell.pz = sw * si;
  ell.qx = -sw * cn - cw * sn * ci;
  ell.qy = -sw * sn + cw * cn * ci;
  ell.qz = cw * si;
}

/* ------------------------------------------------------------- two-body fit */

const rn = new Vector3(), hv = new Vector3(), ev = new Vector3(), qv = new Vector3();

/** Fill `ell` with the osculating ellipse of state (r, v) about a mass mu. Units km, s. */
function ellipseFromState(r: Vector3, v: Vector3, mu: number): void {
  const d = r.length();
  hv.crossVectors(r, v);
  rn.copy(r).divideScalar(d);
  ev.crossVectors(v, hv).divideScalar(mu).sub(rn);
  const e = clamp(ev.length(), 0, 0.99);
  const a = 1 / (2 / d - v.lengthSq() / mu);
  if (ev.lengthSq() < 1e-20) ev.copy(rn);
  ev.normalize();
  qv.crossVectors(hv, ev).normalize();
  ell.a = a;
  ell.e = e;
  ell.px = ev.x; ell.py = ev.y; ell.pz = ev.z;
  ell.qx = qv.x; ell.qy = qv.y; ell.qz = qv.z;
  const x = r.dot(ev) / a + e;
  const y = r.dot(qv) / (a * Math.sqrt(1 - e * e));
  ell.E = Math.atan2(y, x);
}

/* ------------------------------------------------------------ state tables */

/** Cubic Hermite interpolation of uniform samples x,y,z,vx,vy,vz (km, km/day). */
function hermite(s: number[], jd0: number, dt: number, jd: number, out: Vector3): Vector3 {
  const x = (jd - jd0) / dt;
  const i = clamp(Math.floor(x), 0, s.length / 6 - 2);
  const u = x - i, u2 = u * u, u3 = u2 * u;
  const h0 = 2 * u3 - 3 * u2 + 1, h1 = (u3 - 2 * u2 + u) * dt;
  const h2 = -2 * u3 + 3 * u2, h3 = (u3 - u2) * dt;
  const k = i * 6;
  return out.set(
    h0 * s[k] + h1 * s[k + 3] + h2 * s[k + 6] + h3 * s[k + 9],
    h0 * s[k + 1] + h1 * s[k + 4] + h2 * s[k + 7] + h3 * s[k + 10],
    h0 * s[k + 2] + h1 * s[k + 5] + h2 * s[k + 8] + h3 * s[k + 11],
  );
}

const table = new Vector3();
const BLEND_DAYS = 3652.5;

/** Heliocentric planet (or Earth-Moon barycentre) position at jd, ecliptic km. Fills `ell` too. */
function planetPosition(id: string, jd: number, out: Vector3): Vector3 {
  planetElements(id, jd);
  ellipsePoint(ell.E, out);
  const s = OUTER_STATES[id];
  if (!s) return out;
  const end = OUTER_JD0 + (s.length / 6 - 1) * OUTER_STEP;
  const w = clamp(Math.min(jd - OUTER_JD0, end - jd) / BLEND_DAYS, 0, 1);
  if (w > 0) out.lerp(hermite(s, OUTER_JD0, OUTER_STEP, jd, table), w * w * (3 - 2 * w));
  return out;
}

/* -------------------------------------------------------------------- Pluto */

const PLUTO_N = PLUTO_STATES.length / 6;
const PLUTO_JD1 = PLUTO_JD0 + (PLUTO_N - 1) * PLUTO_STEP;
const pr = new Vector3(), pv = new Vector3();

/** Barycentre of the Pluto system, ecliptic km, relative to the Sun. */
function plutoBary(jd: number, out: Vector3): Vector3 {
  const s = PLUTO_STATES;
  if (jd < PLUTO_JD0 || jd > PLUTO_JD1) {
    const early = jd < PLUTO_JD0;
    const k = early ? 0 : (PLUTO_N - 1) * 6;
    pr.set(s[k], s[k + 1], s[k + 2]);
    pv.set(s[k + 3], s[k + 4], s[k + 5]).divideScalar(86400);
    ellipseFromState(pr, pv, GM_SUN);
    const n = Math.sqrt(GM_SUN / ell.a ** 3) * 86400;
    let M = ell.E - ell.e * Math.sin(ell.E) + n * (jd - (early ? PLUTO_JD0 : PLUTO_JD1));
    M %= TWO_PI;
    if (M > Math.PI) M -= TWO_PI;
    if (M < -Math.PI) M += TWO_PI;
    return ellipsePoint(solveKepler(M, ell.e), out);
  }
  return hermite(PLUTO_STATES, PLUTO_JD0, PLUTO_STEP, jd, out);
}

/* --------------------------------------------------------------------- Moon */

const ARCSEC = DEG / 3600;

/** Geocentric Moon, ecliptic J2000 km. */
function lunar(jd: number, out: Vector3): Vector3 {
  const T = (jd - J2000) / 36525;
  const c = clamp(T, -50, 30); // limits the higher-order polynomial terms far from the present
  const c2 = c * c, c3 = c2 * c, c4 = c3 * c;
  const L = (218.3164477 + 481267.88123421 * T - 0.0015786 * c2 + c3 / 538841 - c4 / 65194000) % 360;
  const D = ((297.8501921 + 445267.1114034 * T - 0.0018819 * c2 + c3 / 545868 - c4 / 113065000) % 360) * DEG;
  const M = ((357.5291092 + 35999.0502909 * T - 0.0001536 * c2 + c3 / 24490000) % 360) * DEG;
  const Mp = ((134.9633964 + 477198.8675055 * T + 0.0087414 * c2 + c3 / 69699 - c4 / 14712000) % 360) * DEG;
  const F = ((93.272095 + 483202.0175233 * T - 0.0036539 * c2 - c3 / 3526000 + c4 / 863310000) % 360) * DEG;
  const A1 = (119.75 + 131.849 * T) * DEG;
  const A2 = (53.09 + 479264.29 * T) * DEG;
  const A3 = (313.45 + 481266.484 * T) * DEG;
  const E = 1 - 0.002516 * c - 0.0000074 * c2;
  const Lr = L * DEG;
  let sl = 3958 * Math.sin(A1) + 1962 * Math.sin(Lr - F) + 318 * Math.sin(A2);
  let sr = 0;
  let sb = -2235 * Math.sin(Lr) + 382 * Math.sin(A3) + 175 * Math.sin(A1 - F) + 175 * Math.sin(A1 + F)
    + 127 * Math.sin(Lr - Mp) - 115 * Math.sin(Lr + Mp);
  for (let i = 0; i < TA.length; i++) {
    const t = TA[i];
    const arg = t[0] * D + t[1] * M + t[2] * Mp + t[3] * F;
    const k = t[1] === 0 ? 1 : t[1] === 1 || t[1] === -1 ? E : E * E;
    sl += t[4] * k * Math.sin(arg);
    sr += t[5] * k * Math.cos(arg);
  }
  for (let i = 0; i < TB.length; i++) {
    const t = TB[i];
    const k = t[1] === 0 ? 1 : t[1] === 1 || t[1] === -1 ? E : E * E;
    sb += t[4] * k * Math.sin(t[0] * D + t[1] * M + t[2] * Mp + t[3] * F);
  }
  const lon = (L + sl * 1e-6) * DEG;
  const lat = sb * 1e-6 * DEG;
  const dist = 385000.56 + sr * 1e-3;

  // Ecliptic of date -> ecliptic J2000 (Meeus 21.5).
  const t = clamp(T, -30, 30);
  const eta = (47.0029 * t - 0.03302 * t * t + 0.00006 * t * t * t) * ARCSEC;
  const Pi = 174.876384 * DEG + (-869.8089 * t + 0.03536 * t * t) * ARCSEC;
  const p = (5029.0966 * t + 1.11113 * t * t - 0.000006 * t * t * t) * ARCSEC;
  const l1 = lon - Pi - p;
  const cb = Math.cos(lat);
  const x = dist * cb * Math.cos(l1);
  const y0 = dist * cb * Math.sin(l1);
  const z0 = dist * Math.sin(lat);
  const ce = Math.cos(eta), se = Math.sin(eta);
  const y = ce * y0 - se * z0;
  const z = se * y0 + ce * z0;
  const cp = Math.cos(Pi), sp = Math.sin(Pi);
  return out.set(cp * x - sp * y, sp * x + cp * y, z);
}

/* ------------------------------------------------------------- fitted moons */

const SPAN = 1.15; // centuries from J2000 covered by the fit

function series(s: Series, t: number, lamSeries: boolean): number {
  const tau = t / 36525;
  const tc = clamp(tau, -SPAN, SPAN);
  // Outside the fit, the mean longitude keeps its rate; other polynomials freeze.
  let v = lamSeries
    ? s.c[0] + s.c[1] * tau + s.c[2] * tc * (2 * tau - tc)
    : s.c[0] + s.c[1] * tc + s.c[2] * tc * tc;
  for (let i = 0; i < s.s.length; i++) {
    const q = s.s[i];
    const x = q[0] * t;
    v += q[1] * Math.cos(x) + q[2] * Math.sin(x);
  }
  return v;
}

/** Elements of a fitted moon at time t (days from J2000). */
const mo = { a: 0, h: 0, k: 0, p: 0, q: 0, F: 0 };

/** A shape element, including the short-period terms in the mean longitude. */
function shape(s: Series, t: number, c1: number, s1: number, c2: number, s2: number): number {
  return series(s, t, false) + s.l[0] * c1 + s.l[1] * s1 + s.l[2] * c2 + s.l[3] * s2;
}

function moonElements(m: MoonFit, t: number): void {
  const lam = ((m.n * t) % TWO_PI) + series(m.lam, t, true);
  const c1 = Math.cos(lam), s1 = Math.sin(lam), c2 = Math.cos(2 * lam), s2 = Math.sin(2 * lam);
  mo.a = clamp(shape(m.a, t, c1, s1, c2, s2), 0.5 * m.a.c[0], 1.5 * m.a.c[0]);
  let h = shape(m.h, t, c1, s1, c2, s2), k = shape(m.k, t, c1, s1, c2, s2);
  const e = Math.hypot(h, k);
  if (e > 0.5) { h *= 0.5 / e; k *= 0.5 / e; }
  mo.h = h;
  mo.k = k;
  mo.p = shape(m.p, t, c1, s1, c2, s2);
  mo.q = shape(m.q, t, c1, s1, c2, s2);
  let F = lam;
  for (let i = 0; i < 12; i++) {
    const d = (F - k * Math.sin(F) + h * Math.cos(F) - lam) / (1 - k * Math.cos(F) - h * Math.sin(F));
    F -= d;
    if (Math.abs(d) < 1e-11) break;
  }
  mo.F = F;
}

/** Position on the current fitted ellipse at eccentric longitude F, ecliptic km. */
function moonPoint(m: MoonFit, F: number, out: Vector3): Vector3 {
  const { a, h, k, p, q } = mo;
  const b = 1 / (1 + Math.sqrt(1 - h * h - k * k));
  const cF = Math.cos(F), sF = Math.sin(F);
  const X = a * ((1 - h * h * b) * cF + h * k * b * sF - k);
  const Y = a * ((1 - k * k * b) * sF + h * k * b * cF - h);
  const d = 1 + p * p + q * q;
  const x = (X * (1 - p * p + q * q) + Y * 2 * p * q) / d;
  const y = (X * 2 * p * q + Y * (1 + p * p - q * q)) / d;
  const z = (-X * 2 * p + Y * 2 * q) / d;
  const R = m.R; // rows: fit-frame axes expressed in ecliptic coordinates
  return out.set(x * R[0] + y * R[3] + z * R[6], x * R[1] + y * R[4] + z * R[7], x * R[2] + y * R[5] + z * R[8]);
}

/* ---------------------------------------------------------------- positions */

const moonTmp = new Vector3();

/** Position relative to the parent, ecliptic axes. */
function localEcl(id: string, jd: number, out: Vector3): Vector3 {
  const fit = MOON_FIT[id];
  if (fit) {
    moonElements(fit, jd - J2000);
    return moonPoint(fit, mo.F, out);
  }
  if (id === 'moon') return lunar(jd, out);
  if (id === 'pluto') {
    localEcl('charon', jd, moonTmp);
    return plutoBary(jd, out).addScaledVector(moonTmp, -CHARON_SHARE);
  }
  if (PLANETS[id]) {
    planetPosition(id, jd, out);
    if (id === 'earth') out.addScaledVector(lunar(jd, moonTmp), -MOON_SHARE);
    return out;
  }
  return out.set(0, 0, 0); // the Sun, or an unknown id
}

const toRender = (v: Vector3) => v.set(v.x, v.z, -v.y);

function localPosition(id: string, jd: number, out: Vector3): Vector3 {
  return toRender(localEcl(id, safeJd(jd), out));
}

const parentTmp = new Vector3();

function systemPosition(id: string, jd: number, out: Vector3): Vector3 {
  localPosition(id, jd, out);
  const parent = getBody(id).parentId;
  if (parent && parent !== 'sun') out.add(localPosition(parent, jd, parentTmp));
  return out;
}

/* -------------------------------------------------------------- orientation */

const X_AXIS = new Vector3(1, 0, 0);
const Z_AXIS = new Vector3(0, 0, 1);
const OBLIQUITY = 23.4392911 * DEG;
/** ICRF equatorial -> render axes. */
const EQ_TO_RENDER = new Quaternion().setFromAxisAngle(X_AXIS, -(Math.PI / 2 + OBLIQUITY));
/** Our body frame (+Y north) -> IAU body frame (+Z north). */
const BODY_TO_IAU = new Quaternion().setFromAxisAngle(X_AXIS, Math.PI / 2);
const step = new Quaternion();

const face = new Vector3();
const lockQ = new Quaternion();
const Y_AXIS = new Vector3(0, 1, 0);

/**
 * The IAU prime-meridian rates drift over centuries. Outside the fitted span, ease a synchronous
 * moon into facing its parent exactly, so it stays locked at any date.
 */
function keepLocked(id: string, jd: number, out: Quaternion): void {
  const w = clamp(Math.abs(jd - J2000) / 36525 - SPAN, 0, 1);
  if (w === 0 || !(id === 'moon' || MOON_FIT[id])) return;
  localEcl(id, jd, face);
  toRender(face).negate().applyQuaternion(lockQ.copy(out).invert());
  out.multiply(step.setFromAxisAngle(Y_AXIS, w * Math.atan2(-face.z, face.x)));
}

function orientation(id: string, jd: number, out: Quaternion): Quaternion {
  const r = IAU[id];
  if (!r) return out.identity();
  const t0 = safeJd(jd);
  const d = t0 - J2000;
  const T = clamp(d / 36525, -5, 5); // the linear pole rates only hold for a few centuries
  const dc = clamp(d, -1.8e6, 1.8e6);
  let ra = r.ra[0] + r.ra[1] * T + r.ra[2] * T * T;
  let dec = r.dec[0] + r.dec[1] * T + r.dec[2] * T * T;
  let w = r.w[0] + ((r.w[1] * d) % 360) + r.w[2] * dc * dc;
  for (let i = 0; i < r.terms.length; i++) {
    const t = r.terms[i];
    const a = ((t[0] + ((t[1] * d) / 36525) % 360 + t[2] * T * T) % 360) * DEG;
    const s = Math.sin(a);
    ra += t[3] * s;
    dec += t[4] * Math.cos(a);
    w += t[5] * s;
  }
  out.copy(EQ_TO_RENDER);
  out.multiply(step.setFromAxisAngle(Z_AXIS, (ra + 90) * DEG));
  out.multiply(step.setFromAxisAngle(X_AXIS, (90 - dec) * DEG));
  out.multiply(step.setFromAxisAngle(Z_AXIS, (w % 360) * DEG));
  out.multiply(BODY_TO_IAU);
  keepLocked(id, t0, out);
  return out;
}

/* -------------------------------------------------------------- orbit paths */

const here = new Vector3(), shift = new Vector3(), pt = new Vector3(), before = new Vector3(), vel = new Vector3();

/** (segments + 1) points, the last repeating the first; point 0 is the body's position at jd. */
function orbitPath(id: string, jd: number, segments: number): Float64Array {
  const n = Math.max(3, Math.floor(segments));
  const path = new Float64Array((n + 1) * 3);
  const t = safeJd(jd);
  const fit = MOON_FIT[id];
  if (!fit && id !== 'moon' && id !== 'pluto' && !PLANETS[id]) return path;

  localEcl(id, t, here);
  let start = 0;
  if (fit) {
    moonElements(fit, t - J2000);
    start = mo.F;
    shift.set(0, 0, 0);
  } else {
    if (id === 'moon') {
      lunar(t + 0.01, vel).sub(lunar(t - 0.01, before)).divideScalar(0.02 * 86400);
      ellipseFromState(here, vel, GM_EARTH + GM_MOON);
    } else if (id === 'pluto') {
      plutoBary(t + 0.5, vel).sub(plutoBary(t - 0.5, before)).divideScalar(86400);
      ellipseFromState(plutoBary(t, pt), vel, GM_SUN);
    } else {
      planetPosition(id, t, pt);
    }
    start = ell.E;
    // Earth and Pluto wobble about their barycentres: shift the loop so it passes through them.
    shift.copy(here).sub(ellipsePoint(start, pt));
  }
  for (let i = 0; i <= n; i++) {
    const angle = start + (TWO_PI * (i % n)) / n;
    if (fit) moonPoint(fit, angle, pt);
    else ellipsePoint(angle, pt).add(shift);
    path[i * 3] = pt.x;
    path[i * 3 + 1] = pt.z;
    path[i * 3 + 2] = -pt.y;
  }
  return path;
}

export const ephemeris: Ephemeris = { localPosition, systemPosition, orientation, orbitPath };
