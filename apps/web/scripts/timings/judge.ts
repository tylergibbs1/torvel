/**
 * The rules of `pnpm check:timings`: a timing fails when it is over its budget
 * (apps/web/src/lib/timing-budgets.ts) or slower than its baseline by more than the noise
 * allowance. The baseline is a ratchet: `--update-baseline` only ever lowers an entry, so a
 * speed-up is kept and a slowdown must be fixed (or the budget argued up in review).
 * Pure, so apps/web/test/timings.test.ts pins the rules.
 */
import { TIMING_NAMES, TIMINGS, type TimingName } from "../../src/lib/timing-budgets.ts";

/** Headless timings wobble with machine load: a regression is this much slower, and then some. */
export const NOISE_FACTOR = 1.5;
export const NOISE_SLACK_MS = 100;

export type Measured = Readonly<Partial<Record<TimingName, number>>>;
export type Baseline = Readonly<Record<string, number>>;

/** The middle value of repeated runs; the noise allowance covers what is left. */
export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? (s[mid] as number) : ((s[mid - 1] as number) + (s[mid] as number)) / 2;
}

export function allowance(baselineMs: number): number {
  return Math.round(baselineMs * NOISE_FACTOR + NOISE_SLACK_MS);
}

/** Every failure, in words; empty when the run passes. */
export function judge(measured: Measured, baseline: Baseline): string[] {
  const problems: string[] = [];
  for (const name of TIMING_NAMES) {
    const ms = measured[name];
    if (ms === undefined) {
      problems.push(`${name}: not measured`);
      continue;
    }
    const { budgetMs } = TIMINGS[name];
    if (ms > budgetMs) problems.push(`${name}: ${ms} ms is over its ${budgetMs} ms budget`);
    const base = baseline[name];
    if (base !== undefined && ms > allowance(base))
      problems.push(
        `${name}: ${ms} ms is slower than its baseline ${base} ms (allowed ${allowance(base)})`,
      );
  }
  for (const name of Object.keys(baseline))
    if (!(TIMING_NAMES as readonly string[]).includes(name))
      problems.push(`baseline names ${name}, which is not a timing: remove it`);
  return problems;
}

/** The baseline after a run: each entry the faster of old and new; names no longer timed dropped. */
export function ratchet(measured: Measured, baseline: Baseline): Record<TimingName, number> {
  const out: Partial<Record<TimingName, number>> = {};
  for (const name of TIMING_NAMES) {
    const now = measured[name];
    const before = baseline[name];
    const best = now === undefined ? before : before === undefined ? now : Math.min(now, before);
    if (best !== undefined) out[name] = Math.round(best);
  }
  return out as Record<TimingName, number>;
}
