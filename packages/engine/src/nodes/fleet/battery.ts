import { log } from "../../det-math.ts";

/** A fleet's battery, as compiled: percent levels, percent per metre and percent per second. */
export interface EngineBattery {
  readonly usePerMetre: number;
  readonly chargePerSecond: number;
  readonly taperFrom: number;
  readonly rechargeBelow: number;
  readonly chargeTo: number;
  readonly chargers: number;
  readonly initial: number;
}

/**
 * Seconds to charge from `from` to `to` percent. Below the knee `k` (taperFrom) the level rises
 * at rate r; above it, at r (100 - L) / (100 - k), so L(t) = 100 - (100 - k) e^(-r t / (100 - k))
 * and the time from L0 >= k to L1 is (100 - k) / r * ln((100 - L0) / (100 - L1)).
 */
export function chargeSeconds(from: number, to: number, b: EngineBattery): number {
  if (to <= from) return 0;
  const r = b.chargePerSecond;
  const k = b.taperFrom;
  const linear = (Math.min(to, k) - Math.min(from, k)) / r;
  if (to <= k) return linear;
  const start = Math.max(from, k);
  return linear + ((100 - k) / r) * log((100 - start) / (100 - to));
}
