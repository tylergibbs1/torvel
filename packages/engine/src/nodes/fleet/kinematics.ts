import { roundHalfEven } from "../../rounding.ts";

/** Top speed (m/s) and the constant rates (m/s²) a vehicle speeds up and brakes at. */
export interface EngineKinematics {
  readonly speed: number;
  readonly acceleration: number;
  readonly deceleration: number;
}

/**
 * One drive from rest to rest over `metres`: speed up at `acceleration` to top speed, cruise,
 * brake at `deceleration` (a trapezoid); a drive too short to reach top speed peaks at
 * u = sqrt(2 d a b / (a + b)) and never cruises (a triangle). Every step is + - * / or sqrt,
 * which round exactly on every runtime.
 */
export class Profile {
  readonly metres: number;
  /** Seconds the whole drive takes. */
  readonly seconds: number;
  private readonly k: EngineKinematics;
  /** Where speeding up ends and braking starts, metres from the start. */
  private readonly upTo: number;
  private readonly brakeFrom: number;
  private readonly peak: number;

  constructor(metres: number, k: EngineKinematics) {
    this.metres = metres;
    this.k = k;
    const { speed: v, acceleration: a, deceleration: b } = k;
    const up = (v * v) / (2 * a);
    const down = (v * v) / (2 * b);
    if (up + down <= metres) {
      this.peak = v;
      this.upTo = up;
      this.brakeFrom = metres - down;
      this.seconds = v / a + v / b + (metres - up - down) / v;
    } else {
      const u = Math.sqrt((2 * metres * a * b) / (a + b));
      this.peak = u;
      this.upTo = (u * u) / (2 * a);
      this.brakeFrom = this.upTo;
      this.seconds = u / a + u / b;
    }
  }

  /** Seconds from the start until the vehicle is `x` metres along (0 <= x <= metres). */
  secondsAt(x: number): number {
    const { acceleration: a, deceleration: b } = this.k;
    if (x <= this.upTo) return Math.sqrt((2 * x) / a);
    if (x <= this.brakeFrom) return this.peak / a + (x - this.upTo) / this.peak;
    const left = Math.max(0, this.metres - x);
    return this.seconds - Math.sqrt((2 * left) / b);
  }
}

/** Seconds to whole ticks (1 ms), ties to even, as every duration is converted. */
export const secondsToTicks = (s: number): number => roundHalfEven(s * 1000);
