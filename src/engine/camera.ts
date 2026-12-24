import { Euler, Quaternion, Vector3 } from 'three';
import { ringArrival } from './arrival';
import type { BodyState, SystemFrame } from './frame';
import {
  MAX_DISTANCE_KM, clamp, clampLnAltitude, damp, flightDuration, flightFraction, flightMode, flightRemaining,
  framingDistance, lerp, logLerp, orbitSensitivity, resizeShift, smootherstep, smoothstep, softKeepOut, unwrapNear, wrapAngle, type FlightMode,
} from './math';

export const FOV_DEG = 45;
const TAN_HALF = Math.tan((FOV_DEG * Math.PI) / 360);
const MAX_EL = 1.5;
/** The focused body fills this fraction of the viewport height on arrival. */
const FRAME_FRACTION = 1 / 3;

const azOf = (d: Vector3) => Math.atan2(d.x, d.z);
const elOf = (d: Vector3) => Math.asin(clamp(d.y / d.length(), -1, 1));
/** Unit vector for azimuth/elevation; ecliptic north is +Y. */
const fromAzEl = (az: number, el: number, out: Vector3) =>
  out.set(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));

const a = new Vector3();
const b = new Vector3();
const e = new Euler(0, 0, 0, 'YXZ');

interface Flight {
  source: BodyState; target: BodyState;
  mode: FlightMode;
  t: number; duration: number;
  /** Start offset from the source, and from the target. */
  az0: number; el0: number; d0: number;
  /** Chord angles seen last frame; lets the blend unwrap consistently while bodies move. */
  chordAz: number;
  /** End offset from the target. */
  az1: number; el1: number; overviewDist: number;
  yaw0: number; pitch0: number; yawRef: number;
}

/**
 * Camera state. Position is a float64 point in the system frame; orientation is yaw/pitch with
 * ecliptic north up, so the horizon never rolls. Normally an orbit rig around `focus`; during a
 * flight the pose comes from the flight and the rig takes over exactly where it ended.
 */
export class CameraRig {
  readonly position = new Vector3();
  readonly quaternion = new Quaternion();
  focus: BodyState;
  az = 0; el = 0.2; lnAlt = 10;
  private tAz = 0; private tEl = 0.2; private tLnAlt = 10;
  private vAz = 0; private vEl = 0;
  private yaw = 0; private pitch = 0;
  /** Look direction away from the focus. Held for composed shots, otherwise eased out. */
  private lookYaw = 0; private lookPitch = 0; private lookHeld = false;
  private drift = 0;
  private flight: Flight | null = null;
  private lastRadius = 0;
  private resizeWeight = 1;
  private beforeEnlarge: { from: number; to: number } | null = null;
  private aspect = 1;
  private viewHeight = 1;
  private maxDistance = MAX_DISTANCE_KM;
  onArrive: () => void = () => {};

  constructor(private frame: SystemFrame, focus: BodyState) { this.focus = focus; }

  get flying() { return this.flight !== null; }
  get flightTarget() { return this.flight?.target ?? null; }

  setViewport(w: number, h: number) { this.aspect = w / h; this.viewHeight = h; }

  private framing(body: BodyState) {
    return framingDistance(body.radius, TAN_HALF * Math.min(1, this.aspect * 1.2), FRAME_FRACTION);
  }
  /** Far enough that every orbit fits, seen from `el` above the ecliptic. */
  private overviewDistance(el: number, near: number, side: number) {
    const vertical = (Math.sin(el) * near) / (TAN_HALF * 0.86) + Math.cos(el) * near;
    const horizontal = (side * 1.08) / (TAN_HALF * this.aspect);
    return Math.max(vertical, horizontal);
  }

  /** True while the opening composition is held, before the user takes over. */
  get posed() { return this.lookHeld; }

  /** Jump straight to an orbit pose. */
  place(focus: BodyState, az: number, el: number, altitudeKm: number) {
    this.flight = null;
    this.focus = focus;
    this.az = this.tAz = az;
    this.el = this.tEl = clamp(el, -MAX_EL, MAX_EL);
    this.lnAlt = this.tLnAlt = clampLnAltitude(Math.log(altitudeKm), focus.radius, this.maxDistance);
    this.lastRadius = focus.radius;
    this.vAz = this.vEl = this.lookYaw = this.lookPitch = this.drift = 0;
    this.lookHeld = false;
  }

  /** Opening shot: low over the terminator, body set off-centre so its lit limb sweeps the frame. */
  placeOpening(body: BodyState) {
    a.copy(body.truePos).negate();
    const wide = this.aspect > 1;
    this.place(body, azOf(a) + 1.25, 0.2, body.radius * (wide ? 1.5 : 2.6));
    this.lookYaw = wide ? 0.27 : 0.04;
    this.lookPitch = wide ? 0.17 : 0.2;
    this.lookHeld = true;
    this.drift = 0.004;
  }

  /** Direction from a body for a partly lit view, on whichever side is nearer the approach. */
  private litDirection(body: BodyState, sunward: Vector3, from: Vector3, pole: Vector3 | null, out: { az: number; el: number }) {
    if (!body.parent) {
      out.az = azOf(from);
      out.el = clamp(elOf(from), 0.12, 0.45);
      return;
    }
    const sunAz = azOf(sunward);
    const side = wrapAngle(azOf(from) - sunAz) >= 0 ? 1 : -1;
    const sunEl = elOf(sunward);
    out.az = sunAz + side * 0.95;
    out.el = clamp(sunEl + 0.2, -1.2, 1.2);
    if (!pole) return;
    ringArrival(sunward, pole, from, b);
    out.az = azOf(b);
    out.el = clamp(elOf(b), -1.4, 1.4);
  }

  /** @param sunward target -> star at the predicted arrival time. @param pole axis of a ringed target. */
  flyTo(target: BodyState, sunward: Vector3, pole: Vector3 | null, instant: boolean) {
    this.maxDistance = MAX_DISTANCE_KM;
    const end = { az: 0, el: 0 };
    a.subVectors(this.position, target.pos);
    this.litDirection(target, sunward, a, pole, end);
    this.begin(target, end.az, end.el, 0, instant);
  }

  overview(jd: number, instant: boolean) {
    const g = this.frame.overviewGeometry(jd);
    const el = 0.58;
    const d = this.overviewDistance(el, g.near, g.side);
    this.maxDistance = Math.max(MAX_DISTANCE_KM, d * 1.3);
    this.begin(this.frame.root, g.azimuth, el, d, instant);
  }

  private begin(target: BodyState, az1: number, el1: number, overviewDist: number, instant: boolean) {
    if (instant) {
      this.place(target, az1, el1, (overviewDist || this.framing(target)) - target.radius);
      this.onArrive();
      return;
    }
    // Anchor departure on whichever body the camera is really next to.
    const source = this.nearestAnchor();
    a.subVectors(this.position, source.pos);
    b.subVectors(target.pos, source.pos);
    const sep = b.length();
    const d0 = a.length();
    const d1 = overviewDist || this.framing(target);
    const mode = source === target ? 'toTarget' : flightMode(d0, d1, sep);
    const anchorDist = mode === 'toTarget' ? this.position.distanceTo(target.pos) : d0;
    this.flight = {
      source, target, mode, t: 0,
      duration: flightDuration(anchorDist, d1, source === target ? 0 : sep),
      az0: azOf(a), el0: elOf(a), d0,
      chordAz: NaN, az1, el1, overviewDist,
      yaw0: this.yaw, pitch0: this.pitch, yawRef: NaN,
    };
    this.vAz = this.vEl = this.drift = 0;
  }

  private nearestAnchor() {
    const prev = this.flight;
    if (!prev) return this.focus;
    return this.position.distanceTo(prev.source.pos) / prev.source.radius
      < this.position.distanceTo(prev.target.pos) / prev.target.radius ? prev.source : prev.target;
  }

  /** The user took over: orbit whatever is close, easing the view onto it rather than snapping. */
  interrupt() {
    if (!this.flight) return;
    this.settle(this.nearestAnchor());
  }

  private settle(focus: BodyState) {
    a.subVectors(this.position, focus.pos);
    const { yaw, pitch } = this;
    this.place(focus, azOf(a), elOf(a), Math.max(a.length() - focus.radius, focus.radius * 0.001));
    this.lookYaw = wrapAngle(yaw - this.az);
    this.lookPitch = pitch + this.el;
    this.onArrive();
  }

  // --- input ---
  private takeOver() {
    this.interrupt();
    this.lookHeld = false;
    this.drift = 0;
  }
  drag(dx: number, dy: number, dt: number) {
    this.takeOver();
    const s = orbitSensitivity(Math.exp(this.lnAlt), this.focus.radius, TAN_HALF, this.viewHeight);
    const dAz = (-dx * s) / Math.max(0.25, Math.cos(this.el));
    const dEl = dy * s;
    this.tAz += dAz;
    this.tEl = clamp(this.tEl + dEl, -MAX_EL, MAX_EL);
    const k = damp(20, dt);
    this.vAz = lerp(this.vAz, dAz / dt, k);
    this.vEl = lerp(this.vEl, dEl / dt, k);
  }
  /** @param idle seconds since the pointer last moved; holding still before letting go means stop. */
  release(idle: number) {
    if (idle < 0.08) {
      this.tAz += clamp(this.vAz, -6, 6) * 0.22;
      this.tEl = clamp(this.tEl + clamp(this.vEl, -6, 6) * 0.22, -MAX_EL, MAX_EL);
    }
    this.vAz = this.vEl = 0;
  }
  /** Positive = away. In e-foldings of altitude. */
  zoom(amount: number) {
    this.takeOver();
    this.tLnAlt = clampLnAltitude(this.tLnAlt + amount, this.focus.radius, this.maxDistance);
  }
  keyOrbit(x: number, y: number, dt: number) {
    const s = orbitSensitivity(Math.exp(this.lnAlt), this.focus.radius, TAN_HALF, this.viewHeight) * this.viewHeight * 0.45;
    this.takeOver();
    this.tAz += x * s * dt;
    this.tEl = clamp(this.tEl + y * s * dt, -MAX_EL, MAX_EL);
  }

  /** Call when the enlarge toggle flips: close views keep their framing, distant views their place. */
  beginResize(on: boolean) {
    const f = this.focus;
    const end = f.maxRadius * (on ? f.fullRadiusScale : 1);
    const change = Math.log(end / f.radius);
    this.resizeWeight = change === 0 ? 0 : resizeShift(this.tLnAlt, f.radius, end, on ? null : this.beforeEnlarge) / change;
    this.beforeEnlarge = on ? { from: this.tLnAlt, to: this.tLnAlt + this.resizeWeight * change } : null;
  }

  update(dt: number) {
    if (this.flight) this.stepFlight(this.flight, dt);
    else this.stepOrbit(dt);
    e.set(this.pitch, this.yaw, 0);
    this.quaternion.setFromEuler(e);
  }

  private stepOrbit(dt: number) {
    const f = this.focus;
    if (f.radius !== this.lastRadius) {
      const d = this.resizeWeight * Math.log(f.radius / this.lastRadius);
      this.lnAlt += d; this.tLnAlt += d;
      this.lastRadius = f.radius;
    }
    this.tLnAlt = clampLnAltitude(this.tLnAlt, f.radius, this.maxDistance);
    this.tAz += this.drift * dt;
    this.az += (this.tAz - this.az) * damp(11, dt);
    this.el += (this.tEl - this.el) * damp(11, dt);
    this.lnAlt = clampLnAltitude(this.lnAlt + (this.tLnAlt - this.lnAlt) * damp(9, dt), f.radius, this.maxDistance);
    if (!this.lookHeld) {
      const k = damp(4, dt);
      this.lookYaw -= this.lookYaw * k;
      this.lookPitch -= this.lookPitch * k;
    }
    fromAzEl(this.az, this.el, a);
    this.position.copy(f.pos).addScaledVector(a, f.radius + Math.exp(this.lnAlt));
    this.keepOut(f);
    a.subVectors(this.position, f.pos);
    this.yaw = azOf(a) + this.lookYaw;
    this.pitch = clamp(-elOf(a) + this.lookPitch, -1.55, 1.55);
  }

  /** Push out of every body but the focus, whose clearance the altitude already guarantees. */
  private keepOut(except: BodyState | null) {
    const bodies = this.frame.bodies;
    for (let i = 0; i < bodies.length; i++) {
      const o = bodies[i];
      if (o === except) continue;
      a.subVectors(this.position, o.pos);
      const d = a.length();
      const min = o.radius * 1.08;
      if (d < 2 * min && d > 0) this.position.copy(o.pos).addScaledVector(a, softKeepOut(d, min) / d);
    }
  }

  private stepFlight(f: Flight, dt: number) {
    f.t = Math.min(1, f.t + dt / f.duration);
    const s = smootherstep(f.t);
    const d1 = f.overviewDist || this.framing(f.target);
    if (f.t >= 1) {
      this.place(f.target, f.az1, f.el1, d1 - f.target.radius);
      this.stepOrbit(0);
      this.onArrive();
      return;
    }
    // Swing the travel direction early in the departure and settle it late in the arrival.
    const depart = smootherstep(f.t / 0.62);
    const arrive = smootherstep((f.t - 0.38) / 0.62);

    if (f.mode === 'between') {
      b.subVectors(f.target.pos, f.source.pos);
      const sep = b.length();
      const chordEl = elOf(b);
      if (Number.isNaN(f.chordAz)) f.chordAz = f.az0 + wrapAngle(azOf(b) - f.az0);
      f.chordAz = unwrapNear(azOf(b), f.chordAz);
      // From the source's side...
      fromAzEl(lerp(f.az0, f.chordAz, depart), lerp(f.el0, chordEl, depart), a);
      this.position.copy(f.source.pos).addScaledVector(a, flightFraction(f.d0, d1, sep, s) * sep);
      // ...and from the target's. Both lie on the chord mid-way, so the cross-fade is seamless.
      const backAz = f.chordAz + Math.PI;
      const endAz = unwrapNear(f.az1, backAz);
      fromAzEl(lerp(backAz, endAz, arrive), lerp(-chordEl, f.el1, arrive), a);
      b.copy(f.target.pos).addScaledVector(a, flightRemaining(f.d0, d1, sep, s) * sep);
      this.position.lerp(b, smoothstep(0.35, 0.65, f.t));
    } else if (f.mode === 'fromSource') {
      fromAzEl(f.az1, f.el1, a);
      b.copy(f.target.pos).addScaledVector(a, d1).sub(f.source.pos);
      const endEl = elOf(b);
      if (Number.isNaN(f.chordAz)) f.chordAz = f.az0 + wrapAngle(azOf(b) - f.az0);
      f.chordAz = unwrapNear(azOf(b), f.chordAz);
      const r = logLerp(f.d0, b.length(), s);
      fromAzEl(lerp(f.az0, f.chordAz, s), lerp(f.el0, endEl, s), a);
      this.position.copy(f.source.pos).addScaledVector(a, r);
    } else {
      fromAzEl(f.az0, f.el0, a);
      b.copy(f.source.pos).addScaledVector(a, f.d0).sub(f.target.pos);
      const startEl = elOf(b);
      const startAz = Number.isNaN(f.chordAz) ? f.az1 + wrapAngle(azOf(b) - f.az1) : unwrapNear(azOf(b), f.chordAz);
      f.chordAz = startAz;
      const r = logLerp(b.length(), d1, s);
      fromAzEl(lerp(startAz, f.az1, s), lerp(startEl, f.el1, s), a);
      this.position.copy(f.target.pos).addScaledVector(a, r);
    }
    this.keepOut(null);

    // Turn to face the destination while pulling away; from then on it stays centred.
    a.subVectors(this.position, f.target.pos);
    const look = smootherstep(f.t / 0.6);
    const yaw = azOf(a);
    f.yawRef = Number.isNaN(f.yawRef) ? f.yaw0 + wrapAngle(yaw - f.yaw0) : unwrapNear(yaw, f.yawRef);
    this.yaw = lerp(f.yaw0, f.yawRef, look);
    this.pitch = lerp(f.pitch0, -elOf(a), look);
  }
}

