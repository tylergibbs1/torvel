/**
 * The Results the page shows, copied from the real app: the production-line sample with the
 * "Peak demand, Variant B" scenario against "Peak demand, third assembly station", 50
 * replications on seeds 1–50, 16 h with 1 h warm-up (the experiment scripts/gen-readme-media.ts
 * runs). Every string is what apps/web/src/workspace/results renders for that run; the axes
 * come from the same niceScale the app uses.
 */

export type Goal = "maximize" | "minimize" | null;
/** The call the app prints beside a change: Better/Worse when the KPI has a goal. */
export type Call = "Better" | "Worse" | "Higher" | "Lower";

export interface ScenarioRow {
  readonly name: string;
  readonly mean: number;
  /** Half-width of the 95% interval. */
  readonly half: number;
  /** The mean as the app prints it, with its unit. */
  readonly meanText: string;
  /** Null on the baseline row. */
  readonly change: { readonly text: string; readonly call: Call } | null;
}

export interface KpiResult {
  readonly key: string;
  readonly label: string;
  readonly goal: Goal;
  /** Whether the quantity cannot go below zero (the axis then stops at zero). */
  readonly nonNegative: boolean;
  readonly rows: readonly [ScenarioRow, ScenarioRow];
}

export const BASELINE = "Peak demand, Variant B";
export const CANDIDATE = "Peak demand, third assembly station";

export const ANSWER = {
  title: `${CANDIDATE} raises throughput by 3.6 /h`,
  support: `+3.6 ± 0.2 /h against ${BASELINE} (95% interval), 50 replications per scenario.`,
  method:
    "Each scenario ran 50 replications on seeds 1–50, the same seeds in every scenario, so differences are paired. A change is called better or worse only when it holds after Holm’s adjustment for 1 comparison per KPI, which keeps the chance of any false call at or below 5%.",
} as const;

export const KPIS: readonly KpiResult[] = [
  {
    key: "throughput",
    label: "Throughput",
    goal: "maximize",
    nonNegative: true,
    rows: [
      { name: BASELINE, mean: 10.64, half: 0.07, meanText: "10.64 /h", change: null },
      {
        name: CANDIDATE,
        mean: 14.22,
        half: 0.22,
        meanText: "14.22 /h",
        change: { text: "+3.57 ± 0.23 /h", call: "Better" },
      },
    ],
  },
  {
    key: "cycle",
    label: "Mean cycle time",
    goal: "minimize",
    nonNegative: true,
    rows: [
      { name: BASELINE, mean: 148.7, half: 8.7, meanText: "148.7 min", change: null },
      {
        name: CANDIDATE,
        mean: 41.0,
        half: 3.6,
        meanText: "41.0 min",
        change: { text: "−107.7 ± 6.9 min", call: "Better" },
      },
    ],
  },
  {
    key: "wip",
    label: "Mean WIP",
    goal: "minimize",
    nonNegative: true,
    rows: [
      { name: BASELINE, mean: 37.7, half: 2.6, meanText: "37.7 entities", change: null },
      {
        name: CANDIDATE,
        mean: 10.4,
        half: 1.1,
        meanText: "10.4 entities",
        change: { text: "−27.3 ± 1.9 entities", call: "Better" },
      },
    ],
  },
  {
    key: "utilization",
    label: "Mean station utilization",
    goal: null,
    nonNegative: true,
    rows: [
      { name: BASELINE, mean: 63.4, half: 0.2, meanText: "63.4%", change: null },
      {
        name: CANDIDATE,
        mean: 68.9,
        half: 1.1,
        meanText: "68.9%",
        change: { text: "+5.4 ± 1.1 pp", call: "Higher" },
      },
    ],
  },
];
