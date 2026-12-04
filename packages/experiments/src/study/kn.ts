import { DetMath } from "@torvel/contracts";
import type { Direction } from "./types.ts";

export interface KnOptions {
  /** Number of systems k; they are indexed 0..k−1. */
  readonly systems: number;
  /** First-stage replications (at least 2). */
  readonly n0: number;
  /** 1 − the guaranteed probability of correct selection. */
  readonly alpha: number;
  /** Indifference zone: the smallest difference in means worth detecting. */
  readonly delta: number;
  readonly direction: Direction;
  /** Most replications any system runs before the procedure stops without a selection. */
  readonly maxReplications: number;
  /**
   * Replication `replication` of each listed system, in order. Every system's replication r uses
   * the same seed (common random numbers). A null means the system failed; it is eliminated.
   */
  sample(systems: readonly number[], replication: number): Promise<readonly (number | null)[]>;
}

export interface KnResult {
  readonly outcome: "selected" | "budget-exhausted";
  readonly selected: number | null;
  /** Systems still in contention when the procedure stopped. */
  readonly survivors: number[];
  /** Replications each system ran. */
  readonly replications: number[];
}

/**
 * Kim and Nelson's (2001) fully sequential indifference-zone procedure KN. When the best mean
 * beats every other by at least `delta`, it selects the best with probability at least
 * 1 − alpha, for normal observations. Variances are estimated from the first-stage paired
 * differences S²_il, which is what keeps the guarantee under common random numbers.
 */
export async function knSelect(opts: KnOptions): Promise<KnResult> {
  const k = opts.systems;
  const replications = new Array<number>(k).fill(0);
  if (k === 1) return { outcome: "selected", selected: 0, survivors: [0], replications };
  const n0 = opts.n0;
  const sign = opts.direction === "maximize" ? 1 : -1;
  const obs: number[][] = Array.from({ length: k }, () => []);
  let alive = Array.from({ length: k }, (_, i) => i);

  const draw = async (r: number) => {
    const values = await opts.sample(alive, r);
    const failed = new Set<number>();
    alive.forEach((sys, idx) => {
      replications[sys] = (replications[sys] as number) + 1;
      const v = values[idx];
      if (v === null || v === undefined || !Number.isFinite(v)) failed.add(sys);
      else (obs[sys] as number[]).push(sign * v);
    });
    alive = alive.filter((s) => !failed.has(s));
  };

  for (let r = 0; r < n0; r++) await draw(r);
  const done = (outcome: KnResult["outcome"]): KnResult => ({
    outcome: alive.length === 1 ? "selected" : outcome,
    selected: alive.length === 1 ? (alive[0] as number) : null,
    survivors: [...alive],
    replications,
  });
  if (alive.length <= 1) return done("budget-exhausted");

  // η and h² from the number of systems that started the procedure.
  const eta = 0.5 * (DetMath.exp((-2 / (n0 - 1)) * DetMath.log((2 * opts.alpha) / (k - 1))) - 1);
  const h2 = 2 * eta * (n0 - 1);
  const s2 = new Map<string, number>();
  for (const i of alive) {
    for (const l of alive) {
      if (i >= l) continue;
      const xi = obs[i] as number[];
      const xl = obs[l] as number[];
      let mean = 0;
      for (let r = 0; r < n0; r++) mean += ((xi[r] as number) - (xl[r] as number)) / n0;
      let ss = 0;
      for (let r = 0; r < n0; r++) {
        const d = (xi[r] as number) - (xl[r] as number) - mean;
        ss += d * d;
      }
      s2.set(`${i}:${l}`, ss / (n0 - 1));
    }
  }
  const pairVar = (i: number, l: number) => s2.get(i < l ? `${i}:${l}` : `${l}:${i}`) as number;
  const sums = obs.map((xs) => xs.reduce((a, b) => a + b, 0));

  let r = n0;
  for (;;) {
    const mean = (i: number) => (sums[i] as number) / r;
    const eliminated = new Set<number>();
    for (const i of alive) {
      for (const l of alive) {
        if (i === l) continue;
        const W = Math.max(
          0,
          (opts.delta / (2 * r)) * ((h2 * pairVar(i, l)) / (opts.delta * opts.delta) - r),
        );
        if (mean(i) < mean(l) - W) {
          eliminated.add(i);
          break;
        }
      }
    }
    alive = alive.filter((s) => !eliminated.has(s));
    if (alive.length <= 1 || r >= opts.maxReplications) return done("budget-exhausted");
    const before = new Set(alive);
    await draw(r);
    for (const s of before) {
      if (alive.includes(s)) sums[s] = (sums[s] as number) + ((obs[s] as number[])[r] as number);
    }
    r++;
  }
}
