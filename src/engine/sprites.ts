import {
  AdditiveBlending, BufferAttribute, BufferGeometry, Color, DynamicDrawUsage, Mesh, PlaneGeometry, Points, ShaderMaterial, Vector2,
} from 'three';
import type { BodyState } from './frame';
import { AU_KM, clamp, smoothstep } from './math';
import { isVisible } from './picking';

/** Constant-size dots standing in for bodies whose true disc is too small to see. One draw call. */
export class Markers {
  readonly points: Points;
  private pos: BufferAttribute;
  private look: BufferAttribute;
  private colors: Color[];

  constructor(bodies: readonly BodyState[]) {
    const n = bodies.length;
    const g = new BufferGeometry();
    this.pos = new BufferAttribute(new Float32Array(n * 3), 3).setUsage(DynamicDrawUsage) as BufferAttribute;
    this.look = new BufferAttribute(new Float32Array(n * 2), 2).setUsage(DynamicDrawUsage) as BufferAttribute;
    const col = new Float32Array(n * 3);
    this.colors = bodies.map((b, i) => {
      const c = new Color(b.data.color);
      const m = Math.max(c.r, c.g, c.b);
      c.multiplyScalar(0.95 / m).toArray(col, i * 3);
      return c;
    });
    g.setAttribute('position', this.pos);
    g.setAttribute('look', this.look);
    g.setAttribute('tint', new BufferAttribute(col, 3));
    this.points = new Points(g, new ShaderMaterial({
      transparent: true, depthTest: false, depthWrite: false, toneMapped: false, // occlusion is resolved on the CPU
      uniforms: { uRatio: { value: 1 } },
      vertexShader: /* glsl */`
        attribute vec2 look; attribute vec3 tint; uniform float uRatio;
        varying vec3 vTint; varying float vAlpha; varying float vSize;
        void main(){ vTint = tint; vAlpha = look.x; vSize = look.y * uRatio + 2.0;
          gl_PointSize = vSize; gl_Position = vec4(position.xy, 0.0, look.x > 0.0 ? 1.0 : -1.0); }`,
      fragmentShader: /* glsl */`
        varying vec3 vTint; varying float vAlpha; varying float vSize;
        void main(){ float d = length(gl_PointCoord - 0.5) * vSize; float r = vSize * 0.5 - 1.0;
          float a = clamp(r - d + 0.5, 0.0, 1.0) * vAlpha; if (a <= 0.0) discard; gl_FragColor = vec4(vTint, a); }`,
    }));
    this.points.frustumCulled = false;
    this.points.renderOrder = 1000;
  }

  update(bodies: readonly BodyState[], selectedId: string | null, hoveredId: string | null, pixelRatio: number) {
    (this.points.material as ShaderMaterial).uniforms.uRatio.value = pixelRatio;
    const p = this.pos.array as Float32Array;
    const l = this.look.array as Float32Array;
    for (let i = 0; i < bodies.length; i++) {
      const b = bodies[i];
      const active = b.id === selectedId || b.id === hoveredId;
      let a = 0;
      if (b.parent && isVisible(b, active ? b.id : null)) {
        a = (1 - smoothstep(1, 2.4, b.screenRadius)) * (active ? 1 : b.presence);
        p[i * 3] = b.ndcX; p[i * 3 + 1] = b.ndcY;
      }
      l[i * 2] = a;
      l[i * 2 + 1] = (b.isMoon ? 3 : b.rank === 1 ? 4.6 : 3.8) * (active ? 1.35 : 1);
    }
    this.pos.needsUpdate = true;
    this.look.needsUpdate = true;
  }

  dispose() { this.points.geometry.dispose(); (this.points.material as ShaderMaterial).dispose(); this.colors.length = 0; }
}

/** The star's glare as an eye or lens would show it: always a brilliant point, at any distance. */
export class Glare {
  readonly mesh: Mesh;
  private mat: ShaderMaterial;
  private shown = 0;

  constructor() {
    this.mat = new ShaderMaterial({
      transparent: true, depthTest: false, depthWrite: false, blending: AdditiveBlending, toneMapped: false,
      uniforms: { uCenter: { value: new Vector2() }, uSize: { value: new Vector2() }, uPower: { value: 0 }, uCore: { value: 0.01 }, uHalo: { value: 1 } },
      vertexShader: /* glsl */`uniform vec2 uCenter; uniform vec2 uSize; varying vec2 vP;
        void main(){ vP = position.xy; gl_Position = vec4(uCenter + position.xy * uSize, 0.0, 1.0); }`,
      fragmentShader: /* glsl */`uniform float uPower; uniform float uCore; uniform float uHalo; varying vec2 vP;
        void main(){
          float r = length(vP); if (r >= 1.0) discard;
          float edge = 1.0 - r; edge *= edge;
          float core = exp(-r * r / (uCore * uCore)) * 24.0;
          float halo = 0.0034 / (r * r + 0.0011) + 0.012 / (r + 0.05);
          vec3 c = vec3(1.0, 0.96, 0.9) * core + vec3(1.0, 0.86, 0.68) * halo * edge * uHalo;
          gl_FragColor = vec4(c * uPower, 1.0);
        }`,
    });
    this.mesh = new Mesh(new PlaneGeometry(2, 2), this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 900;
  }

  update(star: BodyState, visibility: number, dt: number, width: number, height: number) {
    // Ease the glare as a limb crosses the star, as an eye adapts.
    this.shown += (visibility - this.shown) * (1 - Math.exp(-dt * 14));
    const u = this.mat.uniforms;
    // Fainter with distance, but in log terms: from Pluto the Sun is still blinding.
    const near = clamp(1 - Math.log10(Math.max(star.dist / AU_KM, 0.01)) * 0.22, 0.5, 1.4);
    const disc = 1 - smoothstep(20, 130, star.screenRadius); // up close the star's own visual takes over
    const size = Math.min(230, height * 0.24) * (0.7 + 0.3 * near) + star.screenRadius;
    const power = this.shown * disc;
    const inView = Math.abs(star.ndcX) < 1 + (2 * size) / width && Math.abs(star.ndcY) < 1 + (2 * size) / height;
    this.mesh.visible = inView && power > 0.004;
    if (!this.mesh.visible) return;
    u.uCenter.value.set(star.ndcX, star.ndcY);
    u.uSize.value.set((2 * size) / width, (2 * size) / height);
    u.uPower.value = power;
    u.uHalo.value = near;
    u.uCore.value = Math.max(1.7, Math.min(star.screenRadius, 8)) / size;
  }

  dispose() { this.mesh.geometry.dispose(); this.mat.dispose(); }
}
