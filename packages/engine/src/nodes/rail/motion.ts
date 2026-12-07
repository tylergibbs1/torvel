import { roundHalfEven } from "../../rounding.ts";

/** Top speed (m/s) and the constant rates (m/s²) a train speeds up and brakes at. */
export interface RailKinematics {
  readonly speed: number;
  readonly acceleration: number;
  readonly deceleration: number;
}

/** One piece of constant acceleration: from `at` seconds, `x` metres along at `v` m/s. */
export interface MotionPhase {
  readonly at: number;
  readonly x: number;
  readonly v: number;
  readonly a: number;
}

/**
 * A run that ends at rest `metres` ahead, starting at speed `u0` (Pachl, Railway Operation and
 * Control, ch. 2: running time from constant acceleration, cruising and braking). Speed up at
 * `a` to the peak, cruise at top speed `v` when the run is long enough, brake at `b` to stop
 * exactly at the end, so the braking distance p²/2b always fits before the stop. When the
 * peak would be below top speed, p = sqrt((2abd + b·u0²)/(a + b)). Every step is + - * / or
 * sqrt, which round exactly on every runtime.
 */
export class Run {
  readonly metres: number;
  /** Seconds the whole run takes. */
  readonly seconds: number;
  readonly phases: readonly MotionPhase[];

  constructor(metres: number, u0: number, k: RailKinematics) {
    this.metres = metres;
    const { speed: v, acceleration: a } = k;
    // Rounding to whole ticks may leave a run a hair short of its normal braking distance:
    // brake a hair harder rather than overrun the stop.
    const b = metres > 0 ? Math.max(k.deceleration, (u0 * u0) / (2 * metres)) : k.deceleration;
    const phases: MotionPhase[] = [];
    if (metres <= 0) {
      this.phases = [{ at: 0, x: 0, v: 0, a: 0 }];
      this.seconds = 0;
      return;
    }
    const top = Math.max(v, u0);
    const up = (top * top - u0 * u0) / (2 * a);
    const down = (top * top) / (2 * b);
    let peak: number;
    let cruise = 0;
    if (up + down <= metres) {
      peak = top;
      cruise = metres - up - down;
    } else {
      peak = Math.max(u0, Math.sqrt((2 * a * b * metres + b * u0 * u0) / (a + b)));
    }
    let t = 0;
    let x = 0;
    if (peak > u0) {
      phases.push({ at: t, x, v: u0, a });
      t += (peak - u0) / a;
      x += (peak * peak - u0 * u0) / (2 * a);
    }
    if (cruise > 0) {
      phases.push({ at: t, x, v: peak, a: 0 });
      t += cruise / peak;
      x += cruise;
    }
    phases.push({ at: t, x, v: peak, a: -b });
    t += peak / b;
    this.phases = phases;
    this.seconds = t;
  }

  private phaseAtX(x: number): MotionPhase {
    let p = this.phases[0] as MotionPhase;
    for (const q of this.phases) if (q.x <= x) p = q;
    return p;
  }

  private phaseAtT(s: number): MotionPhase {
    let p = this.phases[0] as MotionPhase;
    for (const q of this.phases) if (q.at <= s) p = q;
    return p;
  }

  /** Seconds from the start until the front is `x` metres along (clamped to the run). */
  secondsAt(x: number): number {
    if (x <= 0) return 0;
    if (x >= this.metres) return this.seconds;
    const p = this.phaseAtX(x);
    const dx = x - p.x;
    if (p.a === 0) return p.at + dx / p.v;
    // dx = v t + a t²/2: the root reached first.
    const disc = Math.max(0, p.v * p.v + 2 * p.a * dx);
    return p.at + (Math.sqrt(disc) - p.v) / p.a;
  }

  /** Metres along after `s` seconds. */
  positionAt(s: number): number {
    if (s >= this.seconds) return this.metres;
    const p = this.phaseAtT(Math.max(0, s));
    const dt = Math.max(0, s) - p.at;
    return Math.min(this.metres, p.x + p.v * dt + (p.a * dt * dt) / 2);
  }

  /** Speed after `s` seconds. */
  speedAt(s: number): number {
    if (s >= this.seconds) return 0;
    const p = this.phaseAtT(Math.max(0, s));
    return Math.max(0, p.v + p.a * (Math.max(0, s) - p.at));
  }
}

/** Seconds to whole ticks (1 ms), ties to even, as every duration is converted. */
export const toTicks = (s: number): number => roundHalfEven(s * 1000);
