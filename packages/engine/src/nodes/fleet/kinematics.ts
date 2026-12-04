import { roundHalfEven } from "../../rounding.ts";

/** Top speed (m/s) and the constant rates (m/s²) a vehicle speeds up and brakes at. */
export interface EngineKinematics {
  readonly speed: number;
  readonly acceleration: number;
  readonly deceleration: number;
}

/**
 * A stretch of a route under one speed rule: driven at the vehicle's speed, capped by a speed
 * limit (`cap`, m/s, null for none), or carried by a lift at its own speed (`lift`, m/s).
 */
export type EngineStretch =
  | { readonly kind: "drive"; readonly metres: number; readonly cap: number | null }
  | { readonly kind: "lift"; readonly metres: number; readonly mps: number };

/** One stretch as driven: entry and exit speeds, the peak, and where speeding up and braking end. */
interface Run {
  readonly start: number;
  readonly metres: number;
  readonly startS: number;
  readonly seconds: number;
  readonly lift: number | null;
  readonly uIn: number;
  readonly uOut: number;
  readonly peak: number;
  readonly up: number;
  readonly down: number;
}

/**
 * One drive from rest to rest over stretches. On each stretch the vehicle speeds up at `acceleration` towards the stretch's top
 * speed, cruises, and brakes at `deceleration` in time to enter the next stretch at no more than
 * its top speed; it stops before and after a lift, which carries it at the lift's speed. One
 * stretch from rest to rest is the trapezoid (or triangle, when too short to reach top speed) of
 * docs/simulation-semantics.md "Fleets". Every step is + - * / or sqrt, which round exactly on
 * every runtime.
 */
export class Profile {
  readonly metres: number;
  /** Seconds the whole drive takes. */
  readonly seconds: number;
  private readonly runs: readonly Run[];
  private readonly k: EngineKinematics;

  constructor(stretches: readonly EngineStretch[], k: EngineKinematics) {
    this.k = k;
    const top = stretches.map((s) =>
      s.kind === "lift" ? 0 : s.cap === null ? k.speed : Math.min(k.speed, s.cap),
    );
    const n = stretches.length;
    // Speeds at the joins: no more than either side allows, zero at a lift and at the end.
    const u = Array.from({ length: n + 1 }, (_, j) => {
      if (j === 0 || j === n) return 0;
      const before = stretches[j - 1] as EngineStretch;
      const after = stretches[j] as EngineStretch;
      return before.kind === "lift" || after.kind === "lift"
        ? 0
        : Math.min(top[j - 1] as number, top[j] as number);
    });
    const { acceleration: a, deceleration: b } = k;
    for (let j = 1; j < n; j++) {
      const s = stretches[j - 1] as EngineStretch;
      const prev = u[j - 1] as number;
      if (s.kind === "drive")
        u[j] = Math.min(u[j] as number, Math.sqrt(prev * prev + 2 * a * s.metres));
    }
    for (let j = n - 1; j >= 1; j--) {
      const s = stretches[j] as EngineStretch;
      const next = u[j + 1] as number;
      if (s.kind === "drive")
        u[j] = Math.min(u[j] as number, Math.sqrt(next * next + 2 * b * s.metres));
    }
    const runs: Run[] = [];
    let start = 0;
    let startS = 0;
    for (const [j, s] of stretches.entries()) {
      const uIn = u[j] as number;
      const uOut = u[j + 1] as number;
      const run =
        s.kind === "lift"
          ? { lift: s.mps, uIn: 0, uOut: 0, peak: 0, up: 0, down: 0, seconds: s.metres / s.mps }
          : driveRun(s.metres, top[j] as number, uIn, uOut, a, b);
      runs.push({ ...run, start, metres: s.metres, startS });
      start += s.metres;
      startS += run.seconds;
    }
    this.runs = runs;
    this.metres = start;
    this.seconds = startS;
  }

  /** Seconds from the start until the vehicle is `x` metres along (0 <= x <= metres). */
  secondsAt(x: number): number {
    const r = this.runAt((run) => x <= run.start + run.metres);
    if (r === undefined) return 0;
    const dx = Math.max(0, x - r.start);
    if (r.lift !== null) return r.startS + dx / r.lift;
    const { acceleration: a, deceleration: b } = this.k;
    if (dx <= r.up)
      return (
        r.startS +
        (r.uIn === 0
          ? Math.sqrt((2 * dx) / a)
          : (Math.sqrt(r.uIn * r.uIn + 2 * a * dx) - r.uIn) / a)
      );
    if (dx <= r.metres - r.down) return r.startS + (r.peak - r.uIn) / a + (dx - r.up) / r.peak;
    const left = Math.max(0, r.metres - dx);
    const tail =
      r.uOut === 0
        ? Math.sqrt((2 * left) / b)
        : (Math.sqrt(r.uOut * r.uOut + 2 * b * left) - r.uOut) / b;
    return r.startS + r.seconds - tail;
  }

  /** Where the vehicle is, metres along, and how fast it goes, `s` seconds after the start. */
  stateAt(s: number): { metres: number; speed: number } {
    const r = this.runAt((run) => s <= run.startS + run.seconds);
    if (r === undefined) return { metres: 0, speed: 0 };
    const dt = Math.min(Math.max(0, s - r.startS), r.seconds);
    if (r.lift !== null) return { metres: r.start + dt * r.lift, speed: 0 };
    const { acceleration: a, deceleration: b } = this.k;
    const tUp = (r.peak - r.uIn) / a;
    const tDown = (r.peak - r.uOut) / b;
    if (dt <= tUp)
      return { metres: r.start + r.uIn * dt + (a * dt * dt) / 2, speed: r.uIn + a * dt };
    if (dt <= r.seconds - tDown)
      return { metres: r.start + r.up + (dt - tUp) * r.peak, speed: r.peak };
    const back = r.seconds - dt;
    return {
      metres: r.start + r.metres - (r.uOut * back + (b * back * back) / 2),
      speed: r.uOut + b * back,
    };
  }

  /** The first run `found` accepts, else the last; undefined for a drive of no length. */
  private runAt(found: (r: Run) => boolean): Run | undefined {
    return this.runs.find(found) ?? this.runs[this.runs.length - 1];
  }
}

/** One driven stretch from `uIn` to `uOut` under top speed `v`: peak, ramps and seconds. */
function driveRun(metres: number, v: number, uIn: number, uOut: number, a: number, b: number) {
  if (metres === 0) return { lift: null, uIn, uOut, peak: uIn, up: 0, down: 0, seconds: 0 };
  const up = (v * v - uIn * uIn) / (2 * a);
  const down = (v * v - uOut * uOut) / (2 * b);
  if (up + down <= metres) {
    const seconds = (v - uIn) / a + (v - uOut) / b + (metres - up - down) / v;
    return { lift: null, uIn, uOut, peak: v, up, down, seconds };
  }
  const peak = Math.max(
    uIn,
    uOut,
    Math.sqrt((2 * metres * a * b + b * uIn * uIn + a * uOut * uOut) / (a + b)),
  );
  return {
    lift: null,
    uIn,
    uOut,
    peak,
    up: (peak * peak - uIn * uIn) / (2 * a),
    down: metres - (peak * peak - uIn * uIn) / (2 * a),
    seconds: (peak - uIn) / a + (peak - uOut) / b,
  };
}

/** The stretches between `from` and `to` metres along a route. */
export function sliceStretches(
  stretches: readonly EngineStretch[],
  from: number,
  to: number,
): EngineStretch[] {
  const out: EngineStretch[] = [];
  let at = 0;
  for (const s of stretches) {
    const lo = Math.max(at, from);
    const hi = Math.min(at + s.metres, to);
    if (hi > lo) out.push({ ...s, metres: hi - lo });
    at += s.metres;
  }
  return out;
}

/** Seconds to whole ticks (1 ms), ties to even, as every duration is converted. */
export const secondsToTicks = (s: number): number => roundHalfEven(s * 1000);
