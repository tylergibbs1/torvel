import { z } from "zod";
import { DatasetId } from "./analysis.ts";
import { ObjectId } from "./ids.ts";
import { OBJECT_KINDS } from "./model.ts";
import { ObjectState } from "./snapshot.ts";

/**
 * State codes used by history lanes: `state[i]` is an index into this list.
 * Fixed order, also sent with every history as `states`.
 */
export const HISTORY_STATES = ObjectState.options;

/** Fewest segments a caller may ask a lane to be reduced to. */
export const MIN_HISTORY_SEGMENTS = 4;
/** Most segments a caller may ask for per lane. */
export const MAX_HISTORY_SEGMENTS = 100_000;

const Ms = z.number().int().nonnegative();
const Count = z.number().int().nonnegative();
const StateCode = z
  .number()
  .int()
  .min(0)
  .max(HISTORY_STATES.length - 1);

const ascending = (t: readonly number[]) => t.every((x, i) => i === 0 || x > (t[i - 1] ?? x));

/**
 * A segment that stands for several recorded changes (the lane was coarsened
 * to stay within its bound or the requested resolution). Its totals are
 * exact: time per state (`stateMs[k]` is the time in `states[k]`), mean and
 * peak occupancy.
 */
export const MergedObjectSegment = z
  .object({
    i: Count,
    stateMs: z.array(z.number().nonnegative()).length(HISTORY_STATES.length),
    occupancyMean: z.number().nonnegative(),
    occupancyMax: Count,
  })
  .strict();
export type MergedObjectSegment = z.infer<typeof MergedObjectSegment>;

/**
 * One object's state and occupancy over time, columnar. Segment i covers
 * `[t[i], t[i+1])`, the last one `[t[last], history.toMs)`. In an exact
 * segment the object held `state[i]` and `occupancy[i]` throughout; a segment
 * listed in `merged` held several, and `state[i]` is the one held longest.
 */
export const ObjectLane = z
  .object({
    kind: z.enum(OBJECT_KINDS),
    t: z.array(Ms),
    state: z.array(StateCode),
    occupancy: z.array(Count),
    merged: z.array(MergedObjectSegment),
  })
  .strict()
  .refine((l) => l.state.length === l.t.length && l.occupancy.length === l.t.length, {
    message: "t, state and occupancy must have one entry per segment",
  })
  .refine((l) => ascending(l.t), { message: "t must be strictly ascending" })
  .refine((l) => l.merged.every((m) => m.i < l.t.length), {
    message: "merged.i must index a segment",
  });
export type ObjectLane = z.infer<typeof ObjectLane>;

export const MergedSystemSegment = z
  .object({ i: Count, wipMean: z.number().nonnegative(), wipMax: Count })
  .strict();
export type MergedSystemSegment = z.infer<typeof MergedSystemSegment>;

/**
 * Whole-system KPI history, columnar, segments as in `ObjectLane`. `wip` is
 * the work in process at the segment start (exact segments hold it
 * throughout). `arrived` and `completed` count arrivals and completions at
 * instants inside the segment; `cycleTimeMs` is the summed cycle time of
 * those completions. Sums over any run of segments are exact, so throughput
 * and mean cycle time over a window need no resampling.
 */
export const SystemLane = z
  .object({
    t: z.array(Ms),
    wip: z.array(Count),
    arrived: z.array(Count),
    completed: z.array(Count),
    cycleTimeMs: z.array(z.number().nonnegative()),
    merged: z.array(MergedSystemSegment),
  })
  .strict()
  .refine(
    (l) => [l.wip, l.arrived, l.completed, l.cycleTimeMs].every((c) => c.length === l.t.length),
    { message: "every column must have one entry per segment" },
  )
  .refine((l) => ascending(l.t), { message: "t must be strictly ascending" })
  .refine((l) => l.merged.every((m) => m.i < l.t.length), {
    message: "merged.i must index a segment",
  });
export type SystemLane = z.infer<typeof SystemLane>;

/**
 * Recorded history of one run over `[fromMs, toMs)`. The lanes start at the
 * recorded segment that contains the requested start, so `fromMs` may be
 * earlier than asked. `resolutionMs` is the shortest span below which
 * segments may have been merged (0: every change is kept).
 */
/**
 * A dataset's points over the window (`t` ms, `v` its value), as recorded so far: a reader
 * replaces its points from the window's start on with these, like a lane's segments.
 */
const HistoryDataset = z
  .object({
    sampling: z.enum(["change", "interval"]),
    unit: z.enum(["number", "s"]),
    t: z.array(z.number().nonnegative()),
    v: z.array(z.number()),
  })
  .strict()
  .refine((d) => d.t.length === d.v.length, "t and v must align");
export type HistoryDataset = z.infer<typeof HistoryDataset>;

export const RunHistory = z
  .object({
    fromMs: Ms,
    toMs: Ms,
    nowMs: Ms,
    horizonMs: z.number().int().positive(),
    warmupMs: Ms,
    resolutionMs: Ms,
    states: z.array(ObjectState),
    objects: z.record(ObjectId, ObjectLane),
    system: SystemLane,
    /** The model's datasets over [fromMs, toMs]; absent when it defines none. */
    datasets: z.record(DatasetId, HistoryDataset).optional(),
  })
  .strict()
  .refine((h) => h.fromMs <= h.toMs && h.toMs <= h.nowMs, {
    message: "expected fromMs <= toMs <= nowMs",
  });
export type RunHistory = z.infer<typeof RunHistory>;

/**
 * Which part of a run's history to read, as command input fields. `toMs`
 * defaults to the run's current time and is clamped to it; a `toMs` before
 * `fromMs` is refused by the reader.
 */
export const HistoryWindowShape = {
  fromMs: Ms.default(0).describe("Start of the window, ms of model time."),
  toMs: Ms.optional().describe(
    "End of the window (exclusive), ms; default and maximum: the run's current time.",
  ),
  maxSegments: z
    .number()
    .int()
    .min(MIN_HISTORY_SEGMENTS)
    .max(MAX_HISTORY_SEGMENTS)
    .optional()
    .describe(
      "Coarsen each lane to at most this many segments (e.g. a chart's pixel width); totals stay exact.",
    ),
};

/** Exact totals of one object lane over its whole span, which ends at `endMs`. */
export interface LaneTotals {
  /** Time in each state, ms, indexed like `HISTORY_STATES`. */
  readonly stateMs: readonly number[];
  /** Integral of occupancy over time (entity·ms). */
  readonly occupancyArea: number;
  readonly occupancyMax: number;
}

export function laneTotals(lane: ObjectLane, endMs: number): LaneTotals {
  const merged = new Map(lane.merged.map((m) => [m.i, m]));
  const stateMs = HISTORY_STATES.map(() => 0);
  let occupancyArea = 0;
  let occupancyMax = 0;
  lane.t.forEach((start, i) => {
    const len = (lane.t[i + 1] ?? endMs) - start;
    const m = merged.get(i);
    if (m) {
      m.stateMs.forEach((ms, k) => {
        stateMs[k] = (stateMs[k] ?? 0) + ms;
      });
      occupancyArea += m.occupancyMean * len;
      occupancyMax = Math.max(occupancyMax, m.occupancyMax);
      return;
    }
    const k = lane.state[i] ?? 0;
    stateMs[k] = (stateMs[k] ?? 0) + len;
    const q = lane.occupancy[i] ?? 0;
    occupancyArea += q * len;
    occupancyMax = Math.max(occupancyMax, q);
  });
  return { stateMs, occupancyArea, occupancyMax };
}

/** Exact totals of the system lane over its whole span, which ends at `endMs`. */
export interface SystemTotals {
  readonly arrived: number;
  readonly completed: number;
  readonly cycleTimeMs: number;
  /** Integral of WIP over time (entity·ms). */
  readonly wipArea: number;
  readonly wipMax: number;
}

export function systemTotals(lane: SystemLane, endMs: number): SystemTotals {
  const merged = new Map(lane.merged.map((m) => [m.i, m]));
  const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0);
  let wipArea = 0;
  let wipMax = 0;
  lane.t.forEach((start, i) => {
    const len = (lane.t[i + 1] ?? endMs) - start;
    const m = merged.get(i);
    const wip = lane.wip[i] ?? 0;
    wipArea += (m ? m.wipMean : wip) * len;
    wipMax = Math.max(wipMax, m ? m.wipMax : wip);
  });
  return {
    arrived: sum(lane.arrived),
    completed: sum(lane.completed),
    cycleTimeMs: sum(lane.cycleTimeMs),
    wipArea,
    wipMax,
  };
}
