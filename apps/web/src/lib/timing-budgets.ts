/**
 * The user-facing timings and their budgets. Plain data with no DOM, so `pnpm check:timings`
 * (apps/web/scripts/timings) judges against the same numbers the app shows.
 */

/**
 * Every timing and its budget in milliseconds; adding a name here is the only way to time
 * something, and its label (`timings.<name>` in the catalog) says what it spans.
 */
export const TIMINGS = {
  /** Page load → first paint of the app. */
  boot: { budgetMs: 1500 },
  /** Project load starts → a canvas shows it. */
  projectOpen: { budgetMs: 3000 },
  /** Run finishes → its final KPIs in the Run dock. */
  runResults: { budgetMs: 500 },
  /** Experiment finishes → the verdict on Results. */
  experimentVerdict: { budgetMs: 1500 },
  /** Switch to 3D → its first frame. */
  view3d: { budgetMs: 3000 },
  /** Scrub the timeline → the frame at that time. */
  scrub: { budgetMs: 500 },
} as const satisfies Record<string, { readonly budgetMs: number }>;

export type TimingName = keyof typeof TIMINGS;
export const TIMING_NAMES = Object.keys(TIMINGS) as TimingName[];
export const MEASURE_PREFIX = "torvel:";
