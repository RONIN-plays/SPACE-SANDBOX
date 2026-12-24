import {
  LoadingManager, PerspectiveCamera, Quaternion, Scene, Texture, Vector3, WebGLRenderer, type Material, type Mesh, type Object3D,
} from 'three';
import type { EngineApi, Quality, SkyVisual } from '@/contracts/types';
import { BODIES } from '@/data/bodies';
import { ephemeris } from '@/sim/ephemeris';
import { useStore } from '@/state/store';
import { createBodyVisual, createSky } from '@/visuals';
import { CameraRig, FOV_DEG } from './camera';
import { SystemFrame, type BodyState, type Projection } from './frame';
import { GpuTimer } from './gpuTimer';
import { Input } from './input';
import { Labels } from './labels';
import { smootherstep } from './math';
import { Orbits } from './orbits';
import { MIN_HIT_PX, pick } from './picking';
import { Pipeline } from './pipeline';
import { Resolution } from './resolution';
import { Glare, Markers } from './sprites';

const PUBLISH_INTERVAL = 0.1;
const ENLARGE_SECONDS = 1.1;
const DOUBLE_TAP_MS = 380;
const READY_TIMEOUT_MS = 15000;
/** Shown first; the rest load once the opening view is up. */
const FIRST_BODIES = ['sun', 'earth', 'moon'];

export function createEngine(canvas: HTMLCanvasElement, labelRoot: HTMLElement): EngineApi {
  return new Engine(canvas, labelRoot);
}

class Engine implements EngineApi {
  private renderer: WebGLRenderer;
  private pipeline: Pipeline;
  private resolution = new Resolution();
  private camera = new PerspectiveCamera(FOV_DEG, 1, 1e-3, 2e11);
  private skyScene = new Scene();
  private scene = new Scene();
  private frame: SystemFrame;
  private rig: CameraRig;
  private input: Input;
  private labels: Labels;
  private orbits: Orbits;
  private markers: Markers;
  private glare = new Glare();
  private sky: SkyVisual | null = null;
  private manager = new LoadingManager();
  private projection: Projection;

  private jd: number;
  private time = 0;
  private lastT = 0;
  private raf = 0;
  private sincePublish = Infinity;
  private frameMs = 16.7;
  private enlarge = 0; // linear 0..1
  private enlargeOn: boolean;
  private quality: Quality;
  private width = 0;
  private height = 0;
  private disposed = false;
  private lost = false;
  private ready = false;
  private fade = 0;
  /** Files finished / files known, and the eased value the UI sees. */
  private loaded = 0;
  private shownProgress = 0;
  /** Reduced-motion cut: runs once the screen is dark. */
  private cut: (() => void) | null = null;
  private lastTap = { id: '', time: -1e9 };
  private queue: BodyState[] = [];
  private warm: Texture[] = [];
  private warmed = new WeakSet<Texture>();
  private stagger = 0;
  private timers: number[] = [];
  private reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  private abort = new AbortController();
  private observer: ResizeObserver;
  private gpu: GpuTimer | null = null;
  private cpuMs = 0;
  private adaptive = true;

  constructor(private canvas: HTMLCanvasElement, private labelRoot: HTMLElement) {
    const s = useStore.getState();
    this.jd = s.jd;
    this.quality = s.quality;
    this.enlargeOn = s.enlarge;
    this.enlarge = s.enlarge ? 1 : 0;

    this.renderer = new WebGLRenderer({
      canvas, antialias: false, alpha: false, stencil: false, logarithmicDepthBuffer: true, powerPreference: 'high-performance',
    });
    this.renderer.setClearColor(0x000000, 1);
    this.renderer.debug.checkShaderErrors = import.meta.env.DEV; // the check forces a synchronous link
    this.pipeline = new Pipeline(this.renderer);
    // Origin of the floating frame: only orientation ever changes.
    this.camera.position.set(0, 0, 0);
    this.projection = {
      invQuat: new Quaternion(), tanHalfFov: Math.tan((FOV_DEG * Math.PI) / 360), aspect: 1, width: 1, height: 1,
    };

    this.frame = new SystemFrame('sol', BODIES, ephemeris, this.renderer);
    this.frame.updatePositions(this.jd, smootherstep(this.enlarge));
    const home = this.frame.byId.get(s.selectedId ?? 'earth') ?? this.frame.byId.get('earth') ?? this.frame.root;
    this.rig = new CameraRig(this.frame, home);
    this.rig.onArrive = () => useStore.getState().set({ isFlying: false });

    this.orbits = new Orbits(this.frame, ephemeris);
    this.markers = new Markers(this.frame.bodies);
    this.scene.add(this.orbits.group, this.glare.mesh, this.markers.points);
    this.labels = new Labels(labelRoot, this.frame.bodies);
    this.input = new Input(canvas, labelRoot, {
      drag: (dx, dy) => this.rig.drag(dx, dy, Math.max(this.frameMs, 4) / 1000),
      release: (idle) => this.rig.release(idle),
      zoom: (a) => this.rig.zoom(a),
      tap: this.onTap,
    });

    // Without this the canvas would size itself from its own drawing buffer.
    if (!canvas.style.width) { canvas.style.width = '100%'; canvas.style.height = '100%'; canvas.style.display = 'block'; }
    canvas.style.touchAction = 'none';
    this.resize();
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(canvas);
    this.rig.placeOpening(home);

    const signal = this.abort.signal;
    window.addEventListener('resize', () => this.resize(), { signal }); // also fires on DPR change
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.lost = true; }, { signal });
    canvas.addEventListener('webglcontextrestored', () => {
      this.lost = false;
      this.warmed = new WeakSet();
      this.rebuildVisuals();
      this.pipeline.configure(this.quality, 0, 0); // force new targets
      this.resize();
    }, { signal });
    document.addEventListener('visibilitychange', () => (document.hidden ? this.stop() : this.start()), { signal });

    this.load();
    if (import.meta.env.DEV) this.exposeDebug();
    this.start();
  }

  // --- public API ---------------------------------------------------------

  flyTo(id: string) {
    const target = this.frame.byId.get(id);
    if (!target || this.disposed) return;
    useStore.getState().set({ selectedId: id, isFlying: true });
    // Load and compile during the flight, target first, then the rest of its family.
    this.queue = this.queue.filter((b) => b !== target);
    this.ensureVisual(target);
    this.precompile(target);
    const parent = target.parent === this.frame.root ? null : target.parent;
    if (parent) { this.enqueue(parent); for (const c of parent.children) this.enqueue(c); }
    for (const c of target.children) this.enqueue(c);
    this.travel((instant) => this.rig.flyTo(target, this.sunwardOnArrival(target), this.poleOf(target), instant));
  }

  overview() {
    if (this.disposed) return;
    useStore.getState().set({ selectedId: null, isFlying: true });
    this.travel((instant) => this.rig.overview(this.jd, instant));
  }

  setDate(jd: number) {
    if (!Number.isFinite(jd)) return;
    this.jd = jd;
    useStore.getState().set({ jd });
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.stop();
    this.abort.abort();
    for (const t of this.timers) clearTimeout(t);
    this.observer.disconnect();
    this.input.dispose();
    this.labels.dispose();
    this.orbits.dispose();
    this.markers.dispose();
    this.glare.dispose();
    this.sky?.dispose();
    for (const b of this.frame.bodies) b.visual?.dispose();
    this.pipeline.dispose();
    this.renderer.resetState(); // so another engine may take over this same canvas
    this.renderer.dispose();
    this.canvas.style.cursor = '';
    if (import.meta.env.DEV && window.__sandbox?.owner === this) delete window.__sandbox;
    // Browsers cap live contexts; free this one now if the canvas is really gone.
    const { renderer, canvas } = this;
    setTimeout(() => { if (!canvas.isConnected) renderer.forceContextLoss(); }, 0);
  }

  // --- loading ------------------------------------------------------------

  private load() {
    const set = useStore.getState().set;
    set({ ready: false, loadProgress: 0 });
    let started = false;
    const done = () => {
      if (this.ready || this.disposed) return;
      this.ready = true;
      useStore.getState().set({ ready: true, loadProgress: 1 });
      for (const b of this.frame.bodies) if (!b.isMoon) this.enqueue(b);
    };
    this.manager.onStart = () => { started = true; };
    this.manager.onProgress = (_u, loaded, total) => {
      if (this.ready || this.disposed) return;
      if (total) this.loaded = Math.max(this.loaded, loaded / total); // total grows as files name others
    };
    // A failed file still counts as finished for the manager, so onLoad always follows.
    this.manager.onError = (url) => console.warn(`[engine] could not load ${url}`);
    this.manager.onLoad = done;
    this.addSky();
    for (const id of FIRST_BODIES) { const b = this.frame.byId.get(id); if (b) this.ensureVisual(b); }
    this.ensureVisual(this.rig.focus);
    this.timers.push(
      window.setTimeout(() => { if (!started) done(); }, 400),
      window.setTimeout(done, READY_TIMEOUT_MS),
    );
  }

  /** After a context loss: decoded images were released on first upload, so load everything afresh. */
  private rebuildVisuals() {
    const had = this.frame.bodies.filter((b) => b.visual);
    for (const b of had) {
      this.scene.remove(b.visual!.object);
      b.visual!.dispose();
      b.visual = null;
    }
    if (this.sky) { this.skyScene.remove(this.sky.object); this.sky.dispose(); this.sky = null; }
    this.addSky();
    for (const b of had) this.ensureVisual(b);
  }

  private addSky() {
    try {
      this.sky = createSky(this.manager);
      this.skyScene.add(this.sky.object);
    } catch (e) { console.error('[engine] sky failed', e); }
  }

  private enqueue(b: BodyState) { if (!b.visual && !this.queue.includes(b)) this.queue.push(b); }

  private ensureVisual(b: BodyState) {
    if (b.visual) return;
    try {
      b.visual = createBodyVisual(b.data, this.quality, this.manager);
    } catch (e) {
      console.error(`[engine] visual for ${b.id} failed`, e);
      return;
    }
    b.visual.object.visible = false;
    this.scene.add(b.visual.object);
  }

  private precompile(b: BodyState) {
    if (!b.visual) return;
    this.renderer.setRenderTarget(this.pipeline.target); // programs are keyed by output format
    void this.renderer.compileAsync(b.visual.object, this.camera, this.scene).catch(() => {});
    this.renderer.setRenderTarget(null);
  }

  /** One small piece of background work per frame, so nothing arrives as a hitch mid-flight. */
  private background(dt: number) {
    this.stagger -= dt;
    if (!this.ready || this.stagger > 0) return;
    const t = this.warm.pop();
    if (t) {
      if (!this.warmed.has(t) && hasImage(t)) { this.warmed.add(t); this.renderer.initTexture(t); }
      this.stagger = 0.05;
      return;
    }
    const b = this.queue.shift();
    if (b) {
      this.ensureVisual(b);
      this.stagger = 0.12;
      this.precompile(b);
      return;
    }
    // Upload finished textures of bodies not yet on screen.
    for (const s of this.frame.bodies) if (s.visual) collectTextures(s.visual.object, this.warmed, this.warm);
    this.stagger = this.warm.length ? 0 : 1;
  }

  // --- interaction --------------------------------------------------------

  private onTap = (x: number, y: number, labelId: string | null, touch: boolean) => {
    const id = labelId ?? pick(this.frame.bodies, x, y, useStore.getState().selectedId, touch ? 24 : MIN_HIT_PX)?.id;
    if (!id) { this.lastTap.id = ''; return; }
    const now = performance.now();
    if (this.lastTap.id === id && now - this.lastTap.time < DOUBLE_TAP_MS) {
      this.lastTap.id = '';
      this.flyTo(id);
      return;
    }
    this.lastTap.id = id;
    this.lastTap.time = now;
    useStore.getState().set({ selectedId: id });
  };

  private travel(go: (instant: boolean) => void) {
    if (this.reduced.matches) this.cut = () => go(true);
    else go(false);
  }

  /** Where the light will come from when the flight lands, allowing for fast-forwarded time. */
  private sunwardOnArrival(target: BodyState) {
    const { paused, timeRate } = useStore.getState();
    const jd = this.jd + (paused || this.reduced.matches ? 0 : (timeRate * 4) / 86400);
    sunward.set(0, 0, 0);
    for (let b: BodyState | null = target; b?.parent; b = b.parent) sunward.sub(ephemeris.localPosition(b.id, jd, tmp));
    return sunward;
  }

  /** Spin axis of a ringed body, whose rings look dead from their unlit side. */
  private poleOf(b: BodyState) {
    return b.data.rings ? tmp.set(0, 1, 0).applyQuaternion(ephemeris.orientation(b.id, this.jd, quat)) : null;
  }

  private keys(dt: number) {
    const k = this.input.keys;
    if (!k.size) return;
    const x = (k.has('ArrowRight') ? 1 : 0) - (k.has('ArrowLeft') ? 1 : 0);
    const y = (k.has('ArrowUp') ? 1 : 0) - (k.has('ArrowDown') ? 1 : 0);
    if (x || y) this.rig.keyOrbit(x * 2.2, y * 1.8, dt);
    const z = (k.has('-') || k.has('_') ? 1 : 0) - (k.has('+') || k.has('=') ? 1 : 0);
    if (z) this.rig.zoom(z * 1.8 * dt);
  }

  // --- frame loop ---------------------------------------------------------

  private start() {
    if (this.raf || this.disposed || document.hidden) return;
    this.lastT = performance.now();
    this.raf = requestAnimationFrame(this.tick);
  }
  private stop() { cancelAnimationFrame(this.raf); this.raf = 0; }

  private tick = (t: number) => {
    this.raf = requestAnimationFrame(this.tick);
    if (this.lost || this.width === 0) { this.lastT = t; return; }
    const ms = Math.max(0, t - this.lastT);
    this.lastT = t;
    const dt = Math.min(ms / 1000, 0.1); // a hidden tab or a stall must not fling the planets
    if (ms > 0 && ms < 250) this.frameMs += (ms - this.frameMs) * 0.06;
    const t0 = import.meta.env.DEV ? performance.now() : 0;
    this.step(dt);
    if (import.meta.env.DEV) this.cpuMs += (performance.now() - t0 - this.cpuMs) * 0.05;
    if (this.adaptive && this.ready && this.fade >= 1 && this.resolution.sample(ms, dt)) this.resize();
  };

  private step(dt: number) {
    const s = useStore.getState();
    this.time += dt;
    if (!s.paused) this.jd += (dt * s.timeRate) / 86400;
    if (s.quality !== this.quality) this.changeQuality(s.quality);

    if (s.enlarge !== this.enlargeOn) { this.enlargeOn = s.enlarge; this.rig.beginResize(s.enlarge); }
    const goal = this.enlargeOn ? 1 : 0;
    if (this.enlarge !== goal) {
      const d = this.reduced.matches ? 1 : dt / ENLARGE_SECONDS;
      this.enlarge = goal ? Math.min(1, this.enlarge + d) : Math.max(0, this.enlarge - d);
    }

    const { frame, rig, projection: p } = this;
    frame.updatePositions(this.jd, smootherstep(this.enlarge));
    this.keys(dt);
    rig.update(dt);
    p.invQuat.copy(rig.quaternion).invert();
    frame.project(rig.position, p);
    this.camera.quaternion.copy(rig.quaternion);

    const hovered = this.updateHover(s.hoveredId, s.selectedId);
    const focalPx = p.height / 2 / p.tanHalfFov;
    for (let i = 0; i < frame.bodies.length; i++) this.updateVisual(frame.bodies[i]);
    this.sky?.update(this.time, this.renderer.getPixelRatio());
    this.orbits.update(s.showOrbits, rig.posed, dt, this.jd, rig.position, rig.flightTarget ?? rig.focus, s.selectedId, focalPx);
    this.markers.update(frame.bodies, s.selectedId, hovered, this.renderer.getPixelRatio());
    this.glare.update(frame.root, frame.starVisibility(focalPx), dt, p.width, p.height);
    this.labels.update(s.showLabels, s.selectedId, hovered, p.width, p.height);

    this.updateFade(dt);
    this.updateProgress(dt);
    this.gpu?.begin();
    this.pipeline.render(this.skyScene, this.scene, this.camera);
    this.gpu?.end();
    this.background(dt);
    this.publish(dt, s.selectedId);
  }

  private updateVisual(b: BodyState) {
    // Load a moon as soon as it is about to become more than a dot.
    if (!b.visual) { if (this.ready && b.screenRadius > 0.4 && b.presence > 0.1) this.enqueue(b); return; }
    const o = b.visual.object;
    o.visible = b.screenRadius * b.ringExtent > 0.35;
    if (!o.visible) return;
    o.position.copy(b.rel);
    o.scale.setScalar(b.scale);
    ephemeris.orientation(b.id, this.jd, o.quaternion);
    this.frame.fillContext(b, this.time, this.jd);
    b.visual.update(b.ctx);
  }

  private updateHover(prev: string | null, selectedId: string | null) {
    const { input } = this;
    let id: string | null = null;
    if (input.pointer && !input.dragging) {
      id = input.hoverLabelId ?? pick(this.frame.bodies, input.pointer.x, input.pointer.y, selectedId)?.id ?? null;
    }
    if (id !== prev) useStore.getState().set({ hoveredId: id });
    const cursor = input.dragging ? 'grabbing' : id ? 'pointer' : 'grab';
    if (this.canvas.style.cursor !== cursor) this.canvas.style.cursor = cursor;
    return id;
  }

  /** Eases towards the real figure so steps read as movement. Never ahead of it, never delays ready. */
  private updateProgress(dt: number) {
    if (this.ready) return;
    this.shownProgress += (this.loaded * 0.99 - this.shownProgress) * (1 - Math.exp(-dt * 7));
    if (this.shownProgress - useStore.getState().loadProgress > 0.004) useStore.getState().set({ loadProgress: this.shownProgress });
  }

  private updateFade(dt: number) {
    if (this.cut) {
      this.fade = Math.max(0, this.fade - dt / 0.16);
      if (this.fade === 0) { const c = this.cut; this.cut = null; c(); }
    } else if (this.ready && this.fade < 1) {
      this.fade = Math.min(1, this.fade + dt / (this.reduced.matches ? 0.25 : 1.1));
    }
    this.pipeline.fade = this.fade * this.fade * (3 - 2 * this.fade);
  }

  private publish(dt: number, selectedId: string | null) {
    this.sincePublish += dt;
    if (this.sincePublish < PUBLISH_INTERVAL) return;
    this.sincePublish = 0;
    const b = (selectedId && this.frame.byId.get(selectedId)) || this.rig.focus;
    useStore.getState().set({
      jd: this.jd, cameraDistanceKm: Math.max(0, b.dist - b.radius), fps: Math.round(1000 / Math.max(this.frameMs, 1)),
    });
  }

  // --- sizing and quality -------------------------------------------------

  private resize() {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (!w || !h || this.disposed) { this.width = 0; return; }
    this.input.measure();
    if (w !== this.width || h !== this.height) {
      this.width = w; this.height = h;
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      Object.assign(this.projection, { width: w, height: h, aspect: w / h });
      this.rig.setViewport(w, h);
      this.labels.measure();
    }
    const ratio = this.resolution.ratio(this.quality, window.devicePixelRatio || 1);
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(w, h, false);
    this.pipeline.configure(this.quality, this.canvas.width, this.canvas.height);
  }

  private changeQuality(q: Quality) {
    this.quality = q;
    this.resolution.reset();
    for (const b of this.frame.bodies) b.visual?.setQuality(q);
    this.resize();
  }

  // --- debug --------------------------------------------------------------

  private exposeDebug() {
    const gpu = new GpuTimer(this.renderer);
    this.gpu = gpu;
    window.__sandbox = {
      owner: this,
      flyTo: (id) => this.flyTo(id),
      overview: () => this.overview(),
      setDate: (jd) => this.setDate(jd),
      /** Cut to an orbit pose. az is measured from the direction of the Sun, radians. */
      setCamera: (id, altitudeKm, az = 0.9, el = 0.2) => {
        const b = this.frame.byId.get(id);
        if (!b) return;
        this.ensureVisual(b);
        const sun = b.parent ? Math.atan2(-b.truePos.x, -b.truePos.z) : 0;
        this.rig.place(b, sun + az, el, altitudeKm);
        useStore.getState().set({ selectedId: id, isFlying: false });
      },
      measureGpu: (frames) => gpu.measure(frames),
      setAdaptive: (on) => { this.adaptive = on; this.resolution.reset(); this.resize(); },
      setStore: (patch) => useStore.getState().set(patch),
      getState: () => ({
        jd: this.jd,
        ready: this.ready,
        flying: this.rig.flying,
        focus: this.rig.focus.id,
        cameraPosition: this.rig.position.toArray(),
        cameraQuaternion: this.rig.quaternion.toArray(),
        bodies: Object.fromEntries(this.frame.bodies.map((b) => [b.id, {
          position: b.pos.toArray(), relative: b.rel.toArray(), distanceKm: b.dist, radiusKm: b.radius,
          x: b.x, y: b.y, screenRadius: b.screenRadius, occluded: b.occluded, onScreen: b.onScreen,
          presence: b.presence, hasVisual: !!b.visual, occluders: b.ctx.occluders.length,
        }])),
        drawCalls: this.renderer.info.render.calls,
        triangles: this.renderer.info.render.triangles,
        textures: this.renderer.info.memory.textures,
        geometries: this.renderer.info.memory.geometries,
        frameMs: this.frameMs,
        cpuMs: this.cpuMs,
        pixelRatio: this.renderer.getPixelRatio(),
        size: [this.canvas.width, this.canvas.height],
        store: { ...useStore.getState() },
      }),
    };
  }
}

const sunward = new Vector3();
const tmp = new Vector3();
const quat = new Quaternion();

const hasImage = (t: Texture) => {
  const i = t.image as { width?: number; complete?: boolean } | null;
  return !!i && !!i.width && i.complete !== false;
};

function collectTextures(root: Object3D, skip: WeakSet<Texture>, out: Texture[]) {
  root.traverse((o) => {
    const m = (o as Mesh).material as Material | Material[] | undefined;
    if (!m) return;
    for (const one of Array.isArray(m) ? m : [m]) {
      const add = (v: unknown) => {
        if (v instanceof Texture && !v.isRenderTargetTexture && !skip.has(v) && hasImage(v) && !out.includes(v)) out.push(v);
      };
      Object.values(one).forEach(add);
      const uniforms = (one as { uniforms?: Record<string, { value: unknown }> }).uniforms;
      if (uniforms) for (const u of Object.values(uniforms)) add(u.value);
    }
  });
}

interface SandboxDebug {
  owner: unknown;
  flyTo(id: string): void;
  overview(): void;
  setDate(jd: number): void;
  setCamera(id: string, altitudeKm: number, az?: number, el?: number): void;
  /** GPU milliseconds for each of the next frames. */
  measureGpu(frames: number): Promise<number[]>;
  setAdaptive(on: boolean): void;
  setStore(patch: Parameters<ReturnType<typeof useStore.getState>['set']>[0]): void;
  getState(): Record<string, unknown>;
}
declare global { interface Window { __sandbox?: SandboxDebug } }
