/**
 * The Intelligent Driver Model (Treiber, Hennecke and Helbing 2000):
 *
 *   dv/dt = a·[1 − (v/v0)^4 − (s_star / s)²],   s_star = s0 + max(0, v·T + v·Δv / (2·√(a·b)))
 *
 * with Δv = v − v_leader (approach rate). The exponent δ is fixed at 4, as in the
 * paper, so the power is two multiplications: every operation here is exactly
 * rounded IEEE arithmetic, identical on every runtime.
 */
export interface Driver {
  /** Desired speed v0, m/s. */
  readonly v0: number;
  /** Safe time headway T, s. */
  readonly T: number;
  /** Minimum gap at standstill s0, m. */
  readonly s0: number;
  /** Maximum acceleration a, m/s². */
  readonly a: number;
  /** Comfortable deceleration b, m/s². */
  readonly b: number;
}

/** Acceleration on a free road: a·[1 − (v/v0)^4]. */
export function freeAcceleration(d: Driver, v0: number, v: number): number {
  const r = v / v0;
  const r2 = r * r;
  return d.a * (1 - r2 * r2);
}

/**
 * IDM acceleration behind a leader `gap` metres ahead (bumper to bumper) moving at
 * `vLead`. `v0` is the desired speed after speed limits (min of driver and road).
 */
export function idmAcceleration(
  d: Driver,
  v0: number,
  v: number,
  gap: number,
  vLead: number,
): number {
  const dv = v - vLead;
  const sStar = d.s0 + Math.max(0, v * d.T + (v * dv) / (2 * Math.sqrt(d.a * d.b)));
  const g = Math.max(gap, 0.01);
  const q = sStar / g;
  return freeAcceleration(d, v0, v) - d.a * q * q;
}

/** The steady gap behind a leader at the same speed v < v0: (s0 + vT) / √(1 − (v/v0)^4). */
export function equilibriumGap(d: Driver, v0: number, v: number): number {
  const r = v / v0;
  const r2 = r * r;
  return (d.s0 + v * d.T) / Math.sqrt(1 - r2 * r2);
}

/**
 * One ballistic step (Treiber and Kanagaraj 2015): constant acceleration over dt,
 * stopping exactly at v = 0 rather than reversing. Writes [distance, new speed] into out.
 */
export function ballistic(v: number, acc: number, dt: number, out: Float64Array): void {
  const v1 = v + acc * dt;
  if (v1 < 0) {
    out[0] = acc < 0 ? (-0.5 * v * v) / acc : 0;
    out[1] = 0;
    return;
  }
  out[0] = v * dt + 0.5 * acc * dt * dt;
  out[1] = v1;
}
