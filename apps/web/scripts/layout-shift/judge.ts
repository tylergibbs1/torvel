/**
 * Turns what the probe recorded into findings, and findings into a pass or fail against the
 * baseline. Pure, so tests pin the rules (apps/web/test/layout-shift-judge.test.ts).
 */
import type { Box, Recording } from "./probe.ts";

/**
 * An expected move is late, so something arrived and pushed it, when it lands more than LATE_MS
 * after the last input and more than PROMPT_FRAMES frames after it. Counting frames keeps a slow
 * render (no frames while it blocks the page) from passing for a late arrival.
 */
export const LATE_MS = 500;
export const PROMPT_FRAMES = 3;
/** A loading state that matches its view worse than this, in a new entry, fails. */
export const NEW_LOADING_MIN = 95;
/** A skeleton box overlapping its view's box less than this (IoU) is a mismatch. */
const BOX_MIN_IOU = 0.9;

export interface ActionVerdict {
  readonly id: string;
  /** Sum of Layout Instability values with no recent input. */
  readonly cls: number;
  /** Tracked elements that moved without the user moving them. */
  readonly moved: readonly string[];
  readonly problems: readonly string[];
  readonly error: string | null;
}

export interface LoadingVerdict {
  readonly id: string;
  /** Mean overlap (IoU, %) of the skeleton's boxes with the loaded view's. */
  readonly match: number;
  readonly mismatched: readonly string[];
  readonly problems: readonly string[];
  readonly error: string | null;
}

export interface Baseline {
  /** Problems per action: may only go down. */
  readonly actions: Readonly<Record<string, number>>;
  /** Match % per loading state: may only go up. */
  readonly loading: Readonly<Record<string, number>>;
}

const fmtBox = (b: Box) => `${b[0]},${b[1]} ${b[2]}×${b[3]}`;

export function iou(a: Box, b: Box): number {
  const x = Math.max(0, Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0]));
  const y = Math.max(0, Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]));
  const inter = x * y;
  const union = a[2] * a[3] + b[2] * b[3] - inter;
  return union <= 0 ? 1 : inter / union;
}

/** Findings for one recording: unexplained shifts, moves of untouched chrome, and late moves. */
function findings(
  rec: Recording,
  expected: readonly RegExp[],
  live: readonly RegExp[] = [],
): Pick<ActionVerdict, "cls" | "moved" | "problems"> {
  const lastInputBefore = (t: number) =>
    rec.inputs.filter((i) => i <= t).reduce((m, i) => Math.max(m, i), Number.NEGATIVE_INFINITY);
  const prompt = (t: number) => {
    const input = lastInputBefore(t);
    if (!Number.isFinite(input)) return false;
    if (t - input <= LATE_MS) return true;
    return rec.frames.filter((f) => f > input && f < t).length <= PROMPT_FRAMES;
  };
  // Live data drawing itself (a chart's bars, a counter at a line's end) moves nothing around it.
  const isLive = (s: Recording["shifts"][number]) =>
    live.length > 0 && s.sources.every((x) => live.some((r) => r.test(x.node)));
  const unprompted = rec.shifts.filter((s) => !s.hadRecentInput && !prompt(s.t) && !isLive(s));
  const cls = Number(unprompted.reduce((n, s) => n + s.value, 0).toFixed(4));
  const problems: string[] = [];
  if (cls > 0) {
    const nodes = [...new Set(unprompted.flatMap((s) => s.sources.map((x) => x.node)))];
    problems.push(`CLS ${cls} with no input: ${nodes.slice(0, 4).join(", ")}`);
  }
  const moved = new Map<string, string>();
  for (const m of rec.moves) {
    const wanted = expected.some((r) => r.test(m.name));
    const after = m.t - lastInputBefore(m.t);
    if (wanted && prompt(m.t)) continue;
    if (moved.has(m.name)) continue;
    const when = Number.isFinite(after) ? `${after} ms after input` : "with no input";
    moved.set(m.name, `${m.name} ${fmtBox(m.from)} → ${fmtBox(m.to)} ${when}`);
  }
  problems.push(...moved.values());
  return { cls, moved: [...moved.keys()], problems };
}

export function judgeAction(
  action: {
    readonly id: string;
    readonly moves?: readonly string[];
    readonly live?: readonly string[];
  },
  rec: Recording | null,
  error: string | null = null,
): ActionVerdict {
  if (rec === null || error !== null)
    return { id: action.id, cls: 0, moved: [], problems: [], error: error ?? "no recording" };
  const expected = (action.moves ?? []).map((m) => new RegExp(m));
  const live = (action.live ?? []).map((m) => new RegExp(m));
  return { id: action.id, ...findings(rec, expected, live), error: null };
}

/**
 * How well a skeleton stands in for its view: each skeleton box against the loaded box of the
 * same name (missing counts as no overlap), and anything that moved in the swap.
 */
export function compareStructure(
  id: string,
  skeleton: Readonly<Record<string, Box | null>>,
  loaded: Readonly<Record<string, Box | null>>,
  swap: Recording | null,
  error: string | null = null,
  live: readonly string[] = [],
): LoadingVerdict {
  if (error !== null || swap === null)
    return { id, match: 0, mismatched: [], problems: [], error: error ?? "no recording" };
  const keys = Object.keys(skeleton).filter((k) => skeleton[k] !== null);
  if (keys.length === 0)
    return { id, match: 0, mismatched: [], problems: ["no skeleton boxes"], error: null };
  const mismatched: string[] = [];
  let total = 0;
  for (const k of keys) {
    const s = skeleton[k] as Box;
    const l = loaded[k] ?? null;
    const overlap = l ? iou(s, l) : 0;
    total += overlap;
    if (overlap < BOX_MIN_IOU)
      mismatched.push(`${k}: ${fmtBox(s)} vs ${l ? fmtBox(l) : "missing"}`);
  }
  const { problems } = findings(
    swap,
    [],
    live.map((m) => new RegExp(m)),
  );
  return {
    id,
    match: Math.round((total / keys.length) * 100),
    mismatched,
    problems,
    error: null,
  };
}

export interface Ratchet {
  readonly ok: boolean;
  readonly worse: readonly string[];
  readonly better: readonly string[];
}

/** Compares a scan with the baseline: problems may only go down, matches only up. */
export function ratchet(
  actions: readonly ActionVerdict[],
  loading: readonly LoadingVerdict[],
  baseline: Baseline,
): Ratchet {
  const worse: string[] = [];
  const better: string[] = [];
  for (const a of actions) {
    if (a.error) {
      worse.push(`${a.id}: could not run (${a.error})`);
      continue;
    }
    const was = baseline.actions[a.id] ?? 0;
    const now = a.problems.length;
    if (now > was) worse.push(`${a.id}: ${was} → ${now} problems: ${a.problems.join("; ")}`);
    else if (now < was) better.push(`${a.id}: ${was} → ${now} problems`);
  }
  for (const l of loading) {
    if (l.error) {
      worse.push(`loading ${l.id}: could not reach the state (${l.error})`);
      continue;
    }
    const was = baseline.loading[l.id] ?? NEW_LOADING_MIN;
    if (l.match < was)
      worse.push(`loading ${l.id}: match ${was}% → ${l.match}% (${l.mismatched.join("; ")})`);
    else if (l.match > was) better.push(`loading ${l.id}: match ${was}% → ${l.match}%`);
    if (l.problems.length > 0) worse.push(`loading ${l.id}: swap moved ${l.problems.join("; ")}`);
  }
  return { ok: worse.length === 0, worse, better };
}
