import {
  BufferAttribute, BufferGeometry, Color, DynamicDrawUsage, Group, Line, ShaderMaterial, Vector3, NormalBlending,
} from 'three';
import type { Ephemeris } from '@/contracts/types';
import type { BodyState, SystemFrame } from './frame';
import { clamp, smoothstep } from './math';

const PLANET_SEGMENTS = 512;
const MOON_SEGMENTS = 256;
/** Re-derive a path once the clock has moved this fraction of the orbital period. */
const REFRESH_PERIODS = 0.2;

const VERT = /* glsl */`
#include <common>
#include <logdepthbuf_pars_vertex>
attribute float phase;
varying float vPhase; varying vec3 vRel;
void main(){
  vPhase = phase; vRel = position;
  gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
  #include <logdepthbuf_vertex>
}`;
const FRAG = /* glsl */`
#include <common>
#include <logdepthbuf_pars_fragment>
uniform vec3 uColor; uniform float uAlpha; uniform vec3 uBody; uniform float uNear;
varying float vPhase; varying vec3 vRel;
void main(){
  #include <logdepthbuf_fragment>
  // Brightest just behind the body, thinning out along the path it has yet to travel.
  float trail = mix(0.34, 1.0, pow(vPhase, 1.6));
  float d = length((vRel - uBody) / uNear);
  gl_FragColor = vec4(uColor, uAlpha * trail * smoothstep(1.3, 6.0, d));
}`;

/**
 * One orbit. The path is kept in float64 relative to the parent; each frame a camera-relative
 * float32 copy is written, starting and ending exactly on the body so the line cannot drift off it.
 */
class OrbitLine {
  readonly line: Line;
  private n = 0;
  private path!: Float64Array;
  private pos!: BufferAttribute;
  private falloff!: Float32Array;
  private offsets!: Float64Array;
  private pathJd = NaN;
  private direction = 1;
  private readonly mat: ShaderMaterial;
  alpha = 0;

  constructor(readonly body: BodyState, private eph: Ephemeris) {
    const color = new Color(body.data.color);
    // Even out brightness between bodies so dark-coloured ones do not vanish.
    const l = 0.2126 * color.r + 0.7152 * color.g + 0.0722 * color.b;
    color.multiplyScalar(clamp(0.42 / Math.max(l, 0.05), 0.6, 2.2));
    this.mat = new ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, blending: NormalBlending, toneMapped: false,
      uniforms: { uColor: { value: color }, uAlpha: { value: 0 }, uBody: { value: new Vector3() }, uNear: { value: 1 } },
    });
    this.line = new Line(new BufferGeometry(), this.mat);
    this.line.frustumCulled = false;
    this.line.matrixAutoUpdate = false;
    this.line.renderOrder = 10;
    this.line.visible = false;
  }

  needsPath(jd: number) {
    return Number.isNaN(this.pathJd) || Math.abs(jd - this.pathJd) > REFRESH_PERIODS * (this.body.data.orbitalPeriodDays ?? 1e9);
  }

  rebuild(jd: number) {
    const id = this.body.id;
    const path = this.eph.orbitPath(id, jd, this.body.isMoon ? MOON_SEGMENTS : PLANET_SEGMENTS);
    let n = path.length / 3;
    const last = (n - 1) * 3;
    const span = Math.abs(path[0]) + Math.abs(path[1]) + Math.abs(path[2]);
    if (Math.abs(path[0] - path[last]) + Math.abs(path[1] - path[last + 1]) + Math.abs(path[2] - path[last + 2]) < span * 1e-6) n--;
    this.path = path;
    this.pathJd = jd;
    if (n !== this.n) {
      this.n = n;
      this.offsets = vertexOffsets(n);
      const count = this.offsets.length;
      const g = this.line.geometry;
      this.pos = new BufferAttribute(new Float32Array(count * 3), 3).setUsage(DynamicDrawUsage) as BufferAttribute;
      const phase = new Float32Array(count);
      this.falloff = new Float32Array(count);
      for (let i = 0; i < count; i++) {
        const p = this.offsets[i] / n;
        phase[i] = p;
        this.falloff[i] = Math.exp(-Math.min(p, 1 - p) * 22);
      }
      g.setAttribute('position', this.pos);
      g.setAttribute('phase', new BufferAttribute(phase, 1));
    }
    // Which way along the array does the body move?
    const i = this.nearest(this.body.local);
    const j = ((i + 1) % n) * 3;
    const k = ((i + n - 1) % n) * 3;
    const p = this.body.data.orbitalPeriodDays ?? 1;
    this.eph.localPosition(id, jd + p / 400, tmp);
    tmp.sub(this.body.local);
    this.direction = tmp.x * (path[j] - path[k]) + tmp.y * (path[j + 1] - path[k + 1]) + tmp.z * (path[j + 2] - path[k + 2]) >= 0 ? 1 : -1;
  }

  private nearest(q: Vector3) {
    let best = 0; let bestD = Infinity;
    for (let i = 0, o = 0; i < this.n; i++, o += 3) {
      const x = this.path[o] - q.x; const y = this.path[o + 1] - q.y; const z = this.path[o + 2] - q.z;
      const d = x * x + y * y + z * z;
      if (d < bestD) { bestD = d; best = i; }
    }
    return best;
  }

  /** Write the camera-relative vertices. `cam` is in the system frame. */
  write(cam: Vector3) {
    const { path, n, body, direction: dir } = this;
    const q = body.local;
    const near = this.nearest(q);
    // Where along the path the body is, in fractional vertices...
    const nx = ((near + 1) % n) * 3; const pv = ((near + n - 1) % n) * 3; const c = near * 3;
    const fwd = (q.x - path[c]) * (path[nx] - path[pv]) + (q.y - path[c + 1]) * (path[nx + 1] - path[pv + 1])
      + (q.z - path[c + 2]) * (path[nx + 2] - path[pv + 2]) > 0;
    const lo = (fwd ? near : (near + n - 1) % n) * 3;
    const hi = (lo + 3) % (n * 3);
    const dx = path[hi] - path[lo]; const dy = path[hi + 1] - path[lo + 1]; const dz = path[hi + 2] - path[lo + 2];
    const t = clamp(((q.x - path[lo]) * dx + (q.y - path[lo + 1]) * dy + (q.z - path[lo + 2]) * dz) / (dx * dx + dy * dy + dz * dz), 0, 1);
    const at = lo / 3 + t;
    // ...and how far it sits off a path computed a while ago; blended away along the line.
    this.sample(at);
    const ex = q.x - sx; const ey = q.y - sy; const ez = q.z - sz;

    const s = body.distScale;
    const parent = body.parent!.pos;
    const ox = parent.x - cam.x; const oy = parent.y - cam.y; const oz = parent.z - cam.z;
    const out = this.pos.array as Float32Array;
    const count = this.offsets.length;
    for (let k = 1, o = 3; k < count - 1; k++, o += 3) {
      this.sample(at + dir * this.offsets[k]);
      const f = this.falloff[k];
      out[o] = ox + (sx + ex * f) * s;
      out[o + 1] = oy + (sy + ey * f) * s;
      out[o + 2] = oz + (sz + ez * f) * s;
    }
    const end = (count - 1) * 3;
    out[0] = out[end] = body.rel.x; out[1] = out[end + 1] = body.rel.y; out[2] = out[end + 2] = body.rel.z;
    this.pos.needsUpdate = true;
    this.mat.uniforms.uAlpha.value = this.alpha;
    (this.mat.uniforms.uBody.value as Vector3).copy(body.rel);
    this.mat.uniforms.uNear.value = body.radius;
  }

  /** Catmull-Rom position at fractional vertex `u`, into sx, sy, sz. */
  private sample(u: number) {
    const { path, n } = this;
    u -= n * Math.floor(u / n);
    let i1 = Math.floor(u);
    const t = u - i1;
    if (i1 >= n) i1 = 0;
    const i0 = (i1 === 0 ? n - 1 : i1 - 1) * 3; const i2 = (i1 + 1) % n * 3; const i3 = (i1 + 2) % n * 3;
    i1 *= 3;
    const t2 = t * t; const t3 = t2 * t;
    const a = -0.5 * t3 + t2 - 0.5 * t; const b = 1.5 * t3 - 2.5 * t2 + 1;
    const c = -1.5 * t3 + 2 * t2 + 0.5 * t; const d = 0.5 * t3 - 0.5 * t2;
    sx = path[i0] * a + path[i1] * b + path[i2] * c + path[i3] * d;
    sy = path[i0 + 1] * a + path[i1 + 1] * b + path[i2 + 1] * c + path[i3 + 1] * d;
    sz = path[i0 + 2] * a + path[i1 + 2] * b + path[i2 + 2] * c + path[i3 + 2] * d;
  }

  dispose() { this.line.geometry.dispose(); this.mat.dispose(); }
}

const tmp = new Vector3();
let sx = 0; let sy = 0; let sz = 0;

/**
 * Distances along the loop, in path vertices, from the body round to itself. Steps shrink towards
 * the body, where the camera sees the line end-on and an evenly divided polygon would show corners.
 */
function vertexOffsets(n: number) {
  const half: number[] = [0];
  for (let u = 0; ;) {
    u += Math.min(1, 0.02 + u * 0.09);
    if (u >= n / 2) break;
    half.push(u);
  }
  return Float64Array.from([...half, n / 2, ...half.reverse().map((u) => n - u)]);
}

export class Orbits {
  readonly group = new Group();
  private lines: OrbitLine[] = [];
  private fade = 0;
  private cursor = 0;

  constructor(frame: SystemFrame, eph: Ephemeris) {
    for (const b of frame.bodies) {
      if (!b.parent) continue;
      const l = new OrbitLine(b, eph);
      this.lines.push(l);
      this.group.add(l.line);
    }
  }

  /** @param focalPx px per unit tangent, for judging how large each orbit appears. */
  update(show: boolean, posed: boolean, dt: number, jd: number, cam: Vector3, focus: BodyState, selectedId: string | null, focalPx: number) {
    // The opening composition stays clean; lines come up once the user starts exploring.
    this.fade += ((show ? (posed ? 0.3 : 1) : 0) - this.fade) * (1 - Math.exp(-dt * (show ? 3.5 : 7)));
    if (!show && this.fade < 0.01) this.fade = 0;
    // Standing next to a world, the other orbits are only a faint suggestion.
    const close = 1 - smoothstep(12, 160, focus.dist / focus.radius);
    for (let i = 0; i < this.lines.length; i++) {
      const l = this.lines[i];
      const b = l.body;
      const sizePx = ((b.data.semiMajorAxisKm ?? 0) * b.distScale / Math.max(1, tmp.subVectors(b.parent!.pos, cam).length())) * focalPx;
      let alpha = 0.5 * this.fade * smoothstep(5, 26, sizePx) * b.presence;
      if (b.isMoon) alpha *= 0.75;
      const related = b === focus || b.parent === focus || (focus.parent !== null && b.parent === focus.parent && b.isMoon);
      if (!related) alpha *= 1 - 0.8 * close;
      if (b.id === selectedId) alpha = Math.min(0.8, alpha * 1.5);
      l.alpha = alpha;
      l.line.visible = alpha > 0.012;
      if (!l.line.visible) continue;
      // First view must be right immediately; later refreshes are spread one per frame.
      if (l.needsPath(jd) && (i === this.cursor || l.line.geometry.attributes.position === undefined)) l.rebuild(jd);
      l.write(cam);
    }
    this.cursor = (this.cursor + 1) % this.lines.length;
  }

  dispose() { for (const l of this.lines) l.dispose(); }
}
