/**
 * Shared GLSL. Two spaces are used, both body-fixed and measured in equatorial radii so that
 * float32 keeps metre-level precision whatever the body's size:
 *   q-space: true shape, the surface is the spheroid (x, f*y, z)          -> lighting
 *   s-space: y stretched by 1/f so the surface is the unit sphere         -> atmosphere, rays
 * f = polar radius / equatorial radius.
 *
 * Radiance unit: a white Lambert surface under vertical sunlight = uE. Sunlight is the same uE for
 * every body, i.e. each body is auto-exposed. In reality Neptune gets ~900x less light than Earth.
 */
export const COMMON = /* glsl */ `
#define TAU 6.28318530718
const mat3 ROT = mat3(0.00, 0.80, 0.60, -0.80, 0.36, -0.48, -0.60, -0.48, 0.64);
float sq(float x) { return x * x; }

uniform highp sampler3D uNoiseVol;
uniform highp sampler3D uCraterVol;
uniform highp sampler3D uCellVol;
/** Value noise in -1..1 with gradient: (value, d/dx, d/dy, d/dz). See volumes.ts. */
vec4 noised(vec3 x) { return (textureLod(uNoiseVol, x / 16.0, 0.0) * 2.0 - 1.0) * vec4(1.0, 4.0, 4.0, 4.0); }
float noise(vec3 x) { return noised(x).x; }
vec4 craters(vec3 x) { return (textureLod(uCraterVol, x / 8.0, 0.0) * 2.0 - 1.0) / vec4(1.5, 0.6, 0.6, 0.6); }
vec2 cells(vec3 x) { return textureLod(uCellVol, x / 10.0, 0.0).xy; }
float fbm(vec3 p, int oct) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < oct; i++) { s += a * noise(p); p = ROT * p * 2.03 + 11.7; a *= 0.5; }
  return s;
}

/** Fraction of the solar disc (angular radius a) left uncovered by a disc b at separation s. */
float discVisible(float a, float b, float s) {
  float full = min(1.0, sq(b / a));
  return 1.0 - full * (1.0 - smoothstep(abs(a - b), a + b, s));
}
`;

/** Per-texel hashing, only for the one-off passes that fill volumes. */
export const HASHES = /* glsl */ `
float sq(float x) { return x * x; }
ivec3 wrap(ivec3 c, int n) { return ((c % n) + n) % n; }
uint hashU(ivec3 p) {
  uvec3 q = uvec3(p) * uvec3(1597334673u, 3812015801u, 2798796415u);
  uint n = (q.x ^ q.y ^ q.z) * 1597334673u;
  n = (n ^ (n >> 15u)) * 2246822519u;
  return n ^ (n >> 13u);
}
float hash13(ivec3 p) { return float(hashU(p)) * 2.3283064e-10; }
vec3 hash33(ivec3 p) {
  uint n = hashU(p);
  return vec3(uvec3(n, n * 747796405u, (n * 2891336453u) ^ (n >> 9u))) * 2.3283064e-10;
}

/** Value noise in -1..1 with analytic gradient: (value, d/dx, d/dy, d/dz). */
vec4 noised(vec3 x, int period) {
  ivec3 i = ivec3(floor(x));
  vec3 w = fract(x);
  vec3 u = w * w * w * (w * (w * 6.0 - 15.0) + 10.0);
  vec3 du = 30.0 * w * w * (w * (w - 2.0) + 1.0);
  float a = hash13(wrap(i, period)), b = hash13(wrap(i + ivec3(1,0,0), period)), c = hash13(wrap(i + ivec3(0,1,0), period)), d = hash13(wrap(i + ivec3(1,1,0), period));
  float e = hash13(wrap(i + ivec3(0,0,1), period)), f = hash13(wrap(i + ivec3(1,0,1), period)), g = hash13(wrap(i + ivec3(0,1,1), period)), h = hash13(wrap(i + ivec3(1,1,1), period));
  float k1 = b - a, k2 = c - a, k3 = e - a;
  float k4 = a - b - c + d, k5 = a - c - e + g, k6 = a - b - e + f, k7 = -a + b + c - d + e - f - g + h;
  return vec4(
    -1.0 + 2.0 * (a + k1*u.x + k2*u.y + k3*u.z + k4*u.x*u.y + k5*u.y*u.z + k6*u.z*u.x + k7*u.x*u.y*u.z),
    2.0 * du * vec3(k1 + k4*u.y + k6*u.z + k7*u.y*u.z, k2 + k5*u.z + k4*u.x + k7*u.z*u.x, k3 + k6*u.x + k5*u.y + k7*u.x*u.y));
}
/** Bowl craters scattered through 3D cells; returns (height, gradient). Heights scale with size. */
vec4 craters(vec3 x, int period) {
  ivec3 base = ivec3(floor(x - 0.5));
  vec4 sum = vec4(0.0);
  for (int k = 0; k < 8; k++) {
    ivec3 c = base + ivec3(k & 1, (k >> 1) & 1, (k >> 2) & 1);
    vec3 h = hash33(wrap(c, period));
    if (hash13(wrap(c, period) + 7919) > 0.55) continue;
    float r = mix(0.16, 0.45, h.x * h.x);
    vec3 v = x - (vec3(c) + 0.5 + (h - 0.5) * 0.5);
    float len = length(v), t = len / r;
    if (t > 1.65) continue;
    float in1 = max(0.0, 1.0 - t * t);
    float rim = 0.11 * exp(-sq((t - 1.0) / 0.24));
    sum.x += r * (rim - 0.30 * in1 * in1);
    float dh = rim * -2.0 * (t - 1.0) / 0.0576 + 1.2 * t * in1;
    sum.yzw += dh * v / max(len, 1e-5);
  }
  return sum;
}

`;

export const ECLIPSE = /* glsl */ `
uniform vec4 uOcc[4];      // xyz centre, w radius, in q-space; w = 0 when unused
uniform float uSunAng;     // angular radius of the Sun seen from here, rad
uniform vec3 uUmbraGlow;   // light refracted into the umbra by the occluder's own air (Moon only)
vec3 eclipse(vec3 q, vec3 sun) {
  vec3 light = vec3(1.0);
  for (int i = 0; i < 4; i++) {
    vec4 o = uOcc[i];
    if (o.w <= 0.0) continue;
    vec3 d = o.xyz - q;
    float along = dot(d, sun);
    if (along <= 0.0) continue;
    float sep = length(d - sun * along) / along;
    float beta = o.w / along;
    float vis = discVisible(uSunAng, beta, sep);
    float deep = clamp(1.0 - sep / max(beta, 1e-6), 0.0, 1.0);
    light *= vis + (1.0 - vis) * uUmbraGlow * vec3(1.0, exp(-2.2 * deep), exp(-3.5 * deep)) * (1.0 - 0.75 * deep);
  }
  return light;
}
`;

/**
 * Single scattering, two species (molecular R, aerosol M), each exponential in height. Sun optical
 * depth is analytic (Chapman function, Schueler's approximation), so the limb needs one short march and
 * the ground none.
 */
export const ATMOSPHERE = /* glsl */ `
uniform float uTop;        // shell thickness
uniform vec2 uScaleH;      // scale heights R, M
uniform vec3 uTauR;        // vertical optical depths at the surface
uniform vec3 uTauAbs;      // absorption following the R profile (ozone, methane)
uniform vec3 uTauM;        // aerosol scattering
uniform vec3 uTauMAbs;     // aerosol absorption
uniform float uG;          // aerosol asymmetry
uniform float uMulti;      // isotropic stand-in for higher scattering orders
uniform int uSteps;

float chapman(float X, float mu) {
  float c = sqrt(1.5707963 * X);
  if (mu >= 0.0) return c / ((c - 1.0) * mu + 1.0);
  float sn = sqrt(max(0.0, 1.0 - mu * mu));
  return max(0.0, 2.0 * sqrt(1.5707963 * X * sn) * exp(min(X * (1.0 - sn), 16.0)) - c / (1.0 - (c - 1.0) * mu));
}
/** Sunlight reaching radius r = 1 + alt with zenith cosine mu, including the planet's own shadow. */
vec3 sunThrough(float alt, float mu, float sunAng) {
  float r = 1.0 + alt;
  float cR = exp(-alt / uScaleH.x) * chapman(r / uScaleH.x, mu);
  float cM = exp(-alt / uScaleH.y) * chapman(r / uScaleH.y, mu);
  vec3 t = exp(-min(vec3(60.0), (uTauR + uTauAbs) * cR + (uTauM + uTauMAbs) * cM));
  if (mu < 0.0) {
    float sn = sqrt(max(0.0, 1.0 - mu * mu));
    float w = max(sunAng * -mu, 2e-4);
    t *= smoothstep(-w, w, r * sn - 1.0);
  }
  return t;
}
float phaseR(float c) { return 0.75 * (1.0 + c * c); }
float phaseM(float c) { float g2 = uG * uG; return (1.0 - g2) / pow(max(1e-4, 1.0 + g2 - 2.0 * uG * c), 1.5); }

/**
 * Rays that end on the ground, in closed form. The view path's air mass is the Chapman function; the
 * sunlight is taken where the scattering peaks, about one scale height up. p: ground point on the unit
 * sphere, camAlt: camera height. Matches a 12-step march to the eye at a fraction of the cost.
 */
vec3 scatterGround(vec3 p, vec3 rd, float camAlt, vec3 sunS, float cosScatter, float sunAng, out vec3 trans) {
  float mu = clamp(-dot(p, rd), 0.0, 1.0);
  float mR = chapman(1.0 / uScaleH.x, mu) * (1.0 - exp(-camAlt / uScaleH.x));
  float mM = chapman(1.0 / uScaleH.y, mu) * (1.0 - exp(-camAlt / uScaleH.y));
  vec3 ext = (uTauR + uTauAbs) * mR + (uTauM + uTauMAbs) * mM;
  trans = exp(-ext);
  float lean = 1.0 / max(mu, 0.6 * sqrt(uScaleH.x));
  float hs = min(uScaleH.x, camAlt);
  vec3 x = p - rd * 0.8 * hs * lean;
  float r = length(x);
  vec3 sun = sunThrough(max(0.0, r - 1.0), dot(x, sunS) / r, sunAng);
  // Around dusk the light comes from higher and higher air: weigh three layers there.
  float mu0 = dot(p, sunS), dusk = 1.0 - smoothstep(0.12, 0.28, mu0);
  if (dusk > 0.0 && mu0 > -0.45) {
    vec3 soft = vec3(0.0);
    for (int i = 0; i < 3; i++) {
      vec2 k = i == 0 ? vec2(0.5, 0.75) : i == 1 ? vec2(2.2, 0.22) : vec2(4.8, 0.03);
      x = p - rd * k.x * hs * lean;
      r = length(x);
      soft += k.y * sunThrough(max(0.0, r - 1.0), dot(x, sunS) / r, sunAng);
    }
    sun = mix(sun, soft, dusk);
  } else if (mu0 < 0.0) sun = vec3(0.0);
  vec3 src = uTauR * mR * (phaseR(cosScatter) + uMulti) + uTauM * mM * (phaseM(cosScatter) + uMulti);
  return 0.25 * src * (1.0 - trans) / max(ext, vec3(1e-7)) * sun;
}

/**
 * Rays that miss the ground: a short march centred on the closest approach.
 * p: any point on the ray in s-space (near the body, for precision), rd: unit direction,
 * camS, endS: where the camera and the end of the ray lie, measured along rd from closest approach.
 * Titan's haze is too deep for scatterGround, so its ground rays come here too.
 */
vec3 scatterLimb(vec3 p, vec3 rd, float camS, float endS, vec3 sunS, float cosScatter, float sunAng, out vec3 trans) {
  vec3 pm = p - dot(p, rd) * rd;
  float rm2 = dot(pm, pm);
  float top2 = sq(1.0 + uTop);
  trans = vec3(1.0);
  if (rm2 >= top2) return vec3(0.0);
  float sTop = sqrt(top2 - rm2);
  if (camS >= sTop) return vec3(0.0);
  float reach = min(sTop, 3.6 * sqrt(sqrt(rm2) * max(uScaleH.x, uScaleH.y)));
  if (endS < 0.0) reach = sTop;
  float s0 = max(camS, -reach), s1 = min(endS, camS < 0.0 ? reach : sTop);
  float ds = (s1 - s0) / float(uSteps);
  vec3 L = vec3(0.0);
  float pr = phaseR(cosScatter) + uMulti, pmie = phaseM(cosScatter) + uMulti;
  for (int i = 0; i < uSteps; i++) {
    vec3 x = pm + rd * (s0 + (float(i) + 0.5) * ds);
    float r = length(x), alt = max(0.0, r - 1.0);
    vec2 column = exp(-alt / uScaleH) * ds / uScaleH;
    vec3 ext = (uTauR + uTauAbs) * column.x + (uTauM + uTauMAbs) * column.y;
    vec3 stepT = exp(-ext);
    L += trans * (uTauR * column.x * pr + uTauM * column.y * pmie) * (1.0 - stepT) / max(ext, vec3(1e-7))
       * sunThrough(alt, dot(x, sunS) / r, sunAng);
    trans *= stepT;
  }
  return 0.25 * L;
}
`;

export const RING_SAMPLE = /* glsl */ `
uniform sampler2D uRingMap;
uniform vec2 uRingR;       // inner, outer in equatorial radii
/** rgb colour, a = 1 - exp(-normal optical depth). fw: footprint in radii. */
vec4 ringAt(float r, float fw) {
  float u = (r - uRingR.x) / (uRingR.y - uRingR.x);
  float lod = log2(max(1.0, fw / (uRingR.y - uRingR.x) * float(textureSize(uRingMap, 0).x)));
  vec4 c = textureLod(uRingMap, vec2(clamp(u, 0.0, 1.0), 0.5), lod);
  float e = max(fw, 1e-6) / (uRingR.y - uRingR.x);
  c.a *= smoothstep(-e, e, u) * (1.0 - smoothstep(1.0 - e, 1.0 + e, u));
  return c;
}
float ringTau(float a) { return -log(1.0 - min(a, 0.995)); }
`;
