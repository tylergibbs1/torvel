import { normalQuantile, substream } from "@torvel/engine";
import type { UnitRng } from "./types.ts";

/** The study's draws for one purpose ("lhs", "morris", "bootstrap", ...), from its design seed. */
export function rngFor(designSeed: number, purpose: string): UnitRng {
  const stream = substream(designSeed, "study", purpose);
  return { next: () => stream.nextOpen01() };
}

/** A standard normal draw by inversion (one uniform per draw). */
export function normal(rng: UnitRng): number {
  return normalQuantile(rng.next());
}

/** A uniform integer in [0, n). */
export function below(rng: UnitRng, n: number): number {
  return Math.min(n - 1, Math.floor(rng.next() * n));
}

/** A uniformly random permutation of 0..n−1 (Fisher–Yates). */
export function permutation(rng: UnitRng, n: number): number[] {
  const out = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = below(rng, i + 1);
    const t = out[i] as number;
    out[i] = out[j] as number;
    out[j] = t;
  }
  return out;
}
