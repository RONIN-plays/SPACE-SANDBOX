import { ATMOSPHERE, COMMON, ECLIPSE, RING_SAMPLE } from './glsl';

/**
 * Defines: LOOK_ROCKY | LOOK_EARTH | LOOK_CLOUDY, plus ATMO, RINGED, IRREGULAR.
 * Quality is uniform-driven, so changing it never recompiles.
 */
export const surfaceVertex = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
varying vec3 vP;
#ifdef IRREGULAR
attribute vec3 direction;
varying vec3 vPos;
varying vec3 vNor;
#endif
void main() {
  #ifdef IRREGULAR
    vP = direction; vPos = position; vNor = normal;
  #else
    vP = position;
  #endif
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  #include <logdepthbuf_vertex>
}
`;

export const surfaceFragment = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
varying vec3 vP;
#ifdef IRREGULAR
varying vec3 vPos;
varying vec3 vNor;
#endif

uniform vec3 uCam;         // q-space
uniform vec3 uSun;         // q-space direction
uniform vec3 uSunS;        // s-space direction
uniform float uF;          // polar / equatorial radius
uniform float uE;
uniform sampler2D uMap;
uniform sampler2D uNormalMap;
uniform sampler2D uNight;
uniform sampler2D uClouds;
uniform sampler2D uSpec;
uniform vec4 uHas;         // normal, night, clouds, specular
uniform float uSaturation;
uniform vec3 uGrade;
uniform float uGamma2;     // map holds sqrt(colour)
uniform float uSlopes;     // uNormalMap holds slopes instead of normals
uniform vec3 uTint;
uniform float uHasMap;
uniform float uVeil;
uniform float uGaps;
uniform float uBump;
uniform float uDetail;
uniform float uDetailFreq;
uniform float uCraters;
uniform int uOct;
uniform int uCraterOct;
uniform float uTime;
uniform vec3 uSeed;

${COMMON}
${ECLIPSE}
#ifdef ATMO
${ATMOSPHERE}
#endif
#ifdef RINGED
${RING_SAMPLE}
uniform float uRingGain;
#endif

float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
vec3 mapColor(vec2 uv) {
  vec3 c = texture(uMap, uv).rgb;
  c = mix(c, c * c, uGamma2);
  return mix(vec3(luma(c)), c, uSaturation) * uGrade;
}

/**
 * Equirectangular lookup, u = 0.5 at longitude 0. Of two equivalent u's, picks the one that is
 * continuous here, so implicit derivatives have no seam (textureGrad is much slower on Intel).
 */
vec2 sphereUv(vec3 p, float shift) {
  float u = atan(-p.z, p.x) / TAU + 0.5 + shift;
  float a = fract(u), b = fract(u + 0.5) - 0.5;
  return vec2(fwidth(a) < fwidth(b) + 1e-4 ? a : b, asin(clamp(p.y, -1.0, 1.0)) / PI + 0.5);
}

/**
 * Invented relief below the map's resolution: albedo variation in x, slopes in yzw. The domain turns by
 * swapping axes between octaves and the running gradient turns with it. That avoids carrying a
 * matrix. The octave count comes from the CPU: a per-pixel early exit costs more than it saves.
 */
vec4 microRelief(vec3 q, float fw) {
  vec4 sum = vec4(0.0);
  float f = uDetailFreq;
  q = q * f + uSeed;
  for (int i = 0; i < uOct; i++) {
    float w = 1.0 - smoothstep(0.05, 0.20, f * fw);
    sum += w * noised(q) * vec4(0.5, vec3(0.10));
    q = q.yzx * 2.13 + 5.7; sum = sum.xzwy; f *= 2.13;
  }
  int turns = uOct % 3;
  return turns == 0 ? sum : turns == 1 ? sum.xwyz : sum.xzwy;
}
vec4 microCraters(vec3 q, float fw) {
  vec4 sum = vec4(0.0);
  float f = uDetailFreq * 0.35;
  q = q * f + uSeed * 1.7;
  for (int i = 0; i < uCraterOct; i++) {
    float w = 1.0 - smoothstep(0.02, 0.09, f * fw);
    sum += w * uCraters * craters(q);
    q = q.yzx * 2.9 + 3.1; sum = sum.xzwy; f *= 2.9;
  }
  int turns = uCraterOct % 3;
  return turns == 0 ? sum : turns == 1 ? sum.xwyz : sum.xzwy;
}

void main() {
  #include <logdepthbuf_fragment>
  vec3 p = normalize(vP);
  vec3 px = dFdx(p), py = dFdy(p);
  float fw = max(length(px), length(py));
  // Texture-heavy loops run first, while few other values are live (see microRelief).
  #ifndef LOOK_CLOUDY
  // Tilted lattice, so its axes never line up with the poles or the equator.
  vec3 tilted = ROT * p;
  vec4 micro = microRelief(tilted, fw) * uDetail;
  vec4 pits = vec4(0.0);
  #ifndef LOOK_EARTH
    pits = microCraters(tilted, fw);
    pits.yzw = pits.yzw * ROT;
  #endif
  micro.yzw = micro.yzw * ROT;
  #endif
  #ifdef IRREGULAR
    vec3 q = vPos;
    vec3 Ng = normalize(vNor);
  #else
    vec3 q = vec3(p.x, p.y * uF, p.z);
    vec3 Ng = normalize(vec3(p.x, p.y / uF, p.z));
  #endif
  vec3 V = normalize(uCam - q);
  vec3 S = uSun;

  vec2 uv = sphereUv(p, 0.0);

  vec3 east = normalize(vec3(p.z, 0.0, -p.x) + vec3(1e-6, 0.0, 0.0));
  vec3 north = cross(p, east);
  float cosLat = max(0.05, sqrt(max(0.0, 1.0 - p.y * p.y)));

  float mu0g = dot(Ng, S);
  vec3 light = eclipse(q, S);
  float cosPhase = dot(V, S);

  #ifdef RINGED
  {
    float t = -q.y / (abs(S.y) < 1e-4 ? 1e-4 : S.y);
    vec3 hit = q + S * max(t, 0.0);
    float rr = length(hit.xz);
    float a = ringAt(rr, fwidth(rr) + 2.0 * uSunAng * max(t, 0.0) / max(abs(S.y), 0.02)).a;
    if (t > 0.0) light *= exp(-ringTau(a) / max(abs(S.y), 0.01));
  }
  #endif

  vec3 col;

  #ifdef LOOK_CLOUDY
    // Cloud tops: the map is gently sheared along the winds so close-ups are not frozen or blurry.
    float nearFade = uDetail * (1.0 - smoothstep(0.0015, 0.006, fw));
    vec3 bandP = vec3(p.x * 26.0, p.y * 90.0, p.z * 26.0) + uSeed;
    vec4 n1 = noised(bandP + vec3(uTime * 0.010, 0.0, uTime * 0.007));
    vec4 n2 = noised(ROT * bandP * 2.7 + n1.yzw * 0.25 + uTime * 0.016);
    vec2 warp = nearFade * 0.0009 * vec2(n1.y * 0.05 + n1.x + 0.6 * n2.x, 0.35 * (n1.z * 0.05 + n2.y * 0.2));
    vec3 alb = mix(uTint, mapColor(uv + warp), uHasMap);
    alb = mix(alb, uTint, uVeil);
    float fine = 0.0;
    float f = 150.0, amp = 0.5;
    vec3 fp = vec3(p.x, p.y * 3.2, p.z) * 150.0 + n1.yzw * 0.35 + n2.yzw * 0.2 + uSeed + uTime * 0.012;
    for (int i = 0; i < uOct; i++) {
      fine += amp * (1.0 - smoothstep(0.1, 0.45, f * 1.8 * fw)) * noise(fp);
      fp = ROT * fp * 2.2; f *= 2.2; amp *= 0.6;
    }
    alb *= 1.0 + uDetail * 0.20 * fine;
    float mu = max(dot(Ng, V), 0.0);
    // Minnaert law, k ~ 0.95: thick cloud darkens slightly less than Lambert towards the limb.
    float mu0 = max(mu0g, 0.0);
    float lit = mu0 * pow(max(mu0 * mu, 1e-3), -0.05);
    col = uE * alb * light * lit;
    #ifdef ATMO
      col *= 0.35 + 0.65 * sunThrough(0.0, mu0g, uSunAng);
    #endif
    #ifdef RINGED
      // Light scattered off the lit face of the rings; faint, visible on the night side.
      col += uE * alb * uRingGain * smoothstep(-0.05, 0.5, Ng.y * sign(S.y)) * (1.0 - abs(p.y)) * abs(S.y)
           * smoothstep(-1.0, 0.3, dot(normalize(p.xz + 1e-5), normalize(S.xz + 1e-5)));
    #endif
  #else

    vec3 alb = mix(uTint, mapColor(uv), uHasMap);
    vec2 slope = vec2(0.0); // d(height)/d(east, north)
    vec4 nm = texture(uNormalMap, uv);
    float texel = TAU / float(textureSize(uMap, 0).x);
    float stepS = max(texel, fw);
    vec2 duE = vec2(stepS / TAU / cosLat, 0.0), dvN = vec2(0.0, stepS / PI);
    float l0 = luma(alb);
    #ifdef LOOK_EARTH
      float lE = l0, lN = l0;  // has a real normal map
    #else
      float lE = luma(mapColor(uv + duE)), lN = luma(mapColor(uv + dvN));
    #endif
    if (uSlopes > 0.5) slope = (nm.xy * 2.0 - 1.0) * 1.5;
    else if (uHas.x > 0.5) { vec3 n = nm.xyz * 2.0 - 1.0; slope = -n.xy / max(n.z, 0.2) * uBump * 2.0; }
    else if (uHasMap > 0.5) slope = clamp(vec2(lE - l0, lN - l0) / (l0 + 0.12) * uBump * 0.55, -0.6, 0.6);

    float water = 0.0, cloud = 0.0, cloudShade = 0.0;
    vec3 cloudP = p;
    #ifdef LOOK_EARTH
      float sm = texture(uSpec, uv).r;
      float guess = smoothstep(0.0, 0.03, alb.b - alb.r * 1.25) * (1.0 - smoothstep(0.10, 0.22, l0));
      water = mix(guess, smoothstep(0.3, 0.7, sm), uHas.w);
      slope *= 1.0 - water;
      // The map paints the sea a flat bright blue; open ocean reflects only a few percent.
      alb = mix(alb, vec3(0.004, 0.013, 0.030) + alb * 0.08, water);
      // The cloud deck floats ~9 km up; view ray and Sun ray meet it at different places.
      const float HC = 0.0014;
      vec3 rdS = -normalize(vec3(uCam.x, uCam.y / uF, uCam.z) - p);
      float b = dot(p, rdS);
      float back = -b - sqrt(max(0.0, b * b + 2.0 * HC));
      // Both shifts are tiny, so step across the map in the tangent plane instead of redoing the trig.
      vec3 toCloud = rdS * max(back, -0.05), toSun = S * HC / max(mu0g, 0.12);
      cloudP = p + toCloud;
      float drift = uTime * 1.2e-6;
      vec2 perUv = vec2(1.0 / (TAU * cosLat), 1.0 / PI);
      vec2 cuv = uv + vec2(drift, 0.0) + perUv * vec2(dot(toCloud, east), dot(toCloud, north));
      vec2 suv = uv + vec2(drift, 0.0) + perUv * vec2(dot(toSun, east), dot(toSun, north));
      cloud = texture(uClouds, cuv).r * uHas.z;
      cloudShade = texture(uClouds, suv).r * uHas.z;
    #endif

    if (uGaps > 0.5) {
      // Never-imaged regions hold only a smooth bleed of the nearby tone (bake.ts): no relief there.
      float blank = 1.0 - texture(uMap, uv).a;
      micro *= 1.0 - blank; pits *= 1.0 - blank;
    }
    vec3 g = slope.x * east + slope.y * north + (micro.yzw + pits.yzw * 0.8 * uDetail) * (1.0 - water);
    #ifdef LOOK_EARTH
      g *= 0.32;
    #endif
    vec3 N = normalize(Ng - (g - dot(g, Ng) * Ng));
    alb *= 1.0 + (0.26 * micro.x + 0.5 * clamp(pits.x, -0.1, 0.15)) * (1.0 - water);

    float mu0 = dot(N, S), mu = max(dot(Ng, V), 0.02);
    // Bumps may not catch light well past the true terminator.
    float shade = smoothstep(-0.035, 0.02, mu0g);

    #ifdef ATMO
      vec3 sunT = sunThrough(0.0, mu0g, uSunAng);
      vec3 sky = 0.45 * (uTauR + uTauM) * smoothstep(-0.10, 0.35, mu0g) * sqrt(max(sunT, vec3(1e-3)));
    #else
      vec3 sunT = vec3(1.0), sky = vec3(0.0);
    #endif

    #ifdef LOOK_EARTH
      float dayMu = max(mu0, 0.0);
      col = alb * (sunT * dayMu * (1.0 - 0.75 * cloudShade) + sky);
      // Sun glint on wind-roughened sea (Cox-Munk slope distribution, ~6 m/s wind).
      vec3 H = normalize(V + S);
      float ch = max(dot(Ng, H), 1e-3), s2 = 0.034;
      float fres = 0.02 + 0.98 * pow(1.0 - max(dot(H, V), 0.0), 5.0);
      float glint = fres * exp(-(1.0 / (ch * ch) - 1.0) / s2) / (s2 * ch * ch * ch * ch * 4.0 * max(mu, 0.08));
      col += water * min(glint, 6.0) * sunT * smoothstep(0.0, 0.06, mu0g) * (1.0 - cloudShade);
      // Clouds: thick decks brighten; edges get fractal wisps close up.
      float c = cloud;
      float near = 1.0 - smoothstep(0.0004, 0.0016, fw);
      if (near > 0.0) {
        vec3 cp = cloudP * 130.0 + uTime * 0.004;
        float amp = 0.6, wisp = 0.0;
        for (int i = 0; i < clamp(uOct, 2, 4); i++) { wisp += amp * noise(cp); cp = ROT * cp * 2.3; amp *= 0.62; }
        c = clamp(c + near * wisp * 0.55 * smoothstep(0.02, 0.35, c) * (1.15 - c), 0.0, 1.0);
      }
      c = smoothstep(0.03, 0.85, c);
      vec3 cl = 0.95 * (sunT * (0.12 * smoothstep(-0.03, 0.1, mu0g) + 0.88 * max(mu0g, 0.0)) + 1.3 * sky);
      col = mix(col, cl, c * 0.93);
      col *= uE * light;
      // City light is boosted ~1e4x against daylight, as a long night exposure would show it.
      vec3 city = texture(uNight, uv).rgb;
      city = max(city - vec3(0.012, 0.012, 0.018), 0.0);
      float dark = 1.0 - smoothstep(-0.20, -0.02, mu0g);
      col += uHas.y * dark * city * vec3(1.35, 1.05, 0.72) * 1.1 * (1.0 - 0.85 * c);
    #else
      // Dust and regolith: Lommel-Seeliger near full phase (flat, no limb darkening) easing to
      // Lambert at large phase angles (McEwen 1991 lunar-Lambert blend), plus an opposition surge.
      float phase = acos(clamp(cosPhase, -1.0, 1.0));
      float m0 = max(mu0, 0.0);
      float Lw = exp(-phase / 1.05);
      #ifdef ATMO
        Lw *= 0.6;
      #endif
      float refl = mix(m0, 2.0 * m0 / (m0 + mu), Lw);
      float surge = 1.0 + 0.22 * exp(-phase / 0.10);
      col = uE * alb * light * (refl * surge * shade * sunT + sky);
    #endif
  #endif

  #ifdef ATMO
  {
    vec3 camS = vec3(uCam.x, uCam.y / uF, uCam.z);
    vec3 rd = normalize(p - camS);
    vec3 trans;
    #ifdef THICK_HAZE
      vec3 L = scatterLimb(p, rd, dot(camS, rd), dot(p, rd), uSunS, dot(-V, S), uSunAng, trans);
    #else
      vec3 L = scatterGround(p, rd, max(0.0, length(camS) - 1.0), uSunS, dot(-V, S), uSunAng, trans);
    #endif
    col = col * trans + uE * L * light;
  }
  #endif

  gl_FragColor = vec4(max(col, 0.0), 1.0);
}
`;

export const shellVertex = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
varying vec3 vP;
uniform float uShell;
void main() {
  vP = position * uShell;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  #include <logdepthbuf_vertex>
}
`;

/** Limb and sky as seen past the planet's edge. Rays that hit the ground are the surface's job. */
export const shellFragment = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
varying vec3 vP;
uniform vec3 uCam;
uniform vec3 uSun;
uniform vec3 uSunS;
uniform float uF;
uniform float uE;
${COMMON}
${ECLIPSE}
${ATMOSPHERE}
void main() {
  #include <logdepthbuf_fragment>
  vec3 camS = vec3(uCam.x, uCam.y / uF, uCam.z);
  vec3 rd = normalize(vP - camS);
  vec3 rdQ = normalize(vec3(rd.x, rd.y * uF, rd.z));
  vec3 trans;
  float camAlong = dot(camS, rd);
  vec3 pm = vP - dot(vP, rd) * rd;
  // Writing gl_FragDepth rules out early depth tests, so skip pixels the planet covers by hand.
  // The margin keeps edge pixels that MSAA only partly covers with ground.
  float miss = length(pm);
  if (camAlong < 0.0 && miss < 0.9998 - 2.0 * fwidth(miss)) discard;
  vec3 L = scatterLimb(vP, rd, camAlong, 1e9, uSunS, dot(rdQ, uSun), uSunAng, trans);
  L *= eclipse(vec3(pm.x, pm.y * uF, pm.z), uSun);
  // Premultiplied: adds the haze and dims whatever is behind it.
  gl_FragColor = vec4(uE * L, 1.0 - dot(trans, vec3(0.3333)));
}
`;
