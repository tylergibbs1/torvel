import { z } from "zod";

const Ms = z.number().int().nonnegative();
const Index = z.number().int().nonnegative();
/** Millimetres: positions are stored as integers so a log is exact, compact and hashable. */
const Mm = z.number().int();

/**
 * Where every moving agent (a walker, a vehicle) was, as keyframes: frame `k`
 * at `frameMs[k]` holds rows `frameStart[k]` to `frameStart[k + 1] - 1`, one per
 * agent present then, listed by agent id. A reader places an agent at any time
 * by interpolating between the two frames around it (`placeTracksAt`), so a
 * picture at time t is the same whether the reader played to t or sought to it:
 * the same contract as the stay-based `MotionLog`, for agents that move freely
 * rather than from object to object.
 *
 * `lane` is a per-row integer for the view (a lane index for vehicles, a state
 * code for walkers); it is not interpolated.
 */
export const TrackLog = z
  .object({
    fromMs: Ms,
    toMs: Ms,
    /** Time between keyframes. */
    sampleMs: z.number().int().positive(),
    /** False when frames were dropped because the recorder's bound was reached. */
    complete: z.boolean(),
    frameMs: z.array(Ms),
    /** One more entry than `frameMs`: the end of the last frame's rows. */
    frameStart: z.array(Index),
    agent: z.array(Index),
    xMm: z.array(Mm),
    yMm: z.array(Mm),
    lane: z.array(z.number().int()),
  })
  .strict()
  .refine((t) => t.frameStart.length === t.frameMs.length + 1, {
    message: "frameStart needs one entry per frame plus the end",
  })
  .refine(
    (t) => [t.xMm, t.yMm, t.lane].every((c) => c.length === t.agent.length),
    "every row column must have one entry per row",
  )
  .refine(
    (t) =>
      t.frameStart[0] === 0 &&
      t.frameStart.at(-1) === t.agent.length &&
      t.frameStart.every((s, i) => i === 0 || s >= (t.frameStart[i - 1] ?? 0)),
    "frameStart must rise from 0 to the row count",
  )
  .refine(
    (t) => t.frameMs.every((ms, i) => i === 0 || ms > (t.frameMs[i - 1] ?? ms)),
    "frames must be in time order",
  )
  .refine(
    (t) =>
      t.frameMs.every((_, k) => {
        const end = t.frameStart[k + 1] ?? 0;
        for (let r = (t.frameStart[k] ?? 0) + 1; r < end; r++)
          if ((t.agent[r] ?? 0) <= (t.agent[r - 1] ?? 0)) return false;
        return true;
      }),
    "rows in a frame must be listed by agent id",
  );
export type TrackLog = z.infer<typeof TrackLog>;

export interface PlacedAgent {
  readonly agent: number;
  readonly xMm: number;
  readonly yMm: number;
  readonly lane: number;
}

function frameAt(frameMs: readonly number[], t: number): number {
  let lo = 0;
  let hi = frameMs.length - 1;
  if (hi < 0 || t < (frameMs[0] ?? 0)) return -1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if ((frameMs[mid] ?? 0) <= t) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/**
 * Every agent's position at `t` (ms): linear between the keyframes around t.
 * An agent missing from the next frame (it left) stays at its last keyframe
 * until that frame; one appearing in the next frame shows from that frame on.
 * Pure: the result depends only on the log and t.
 */
export function placeTracksAt(log: TrackLog, t: number): PlacedAgent[] {
  const k = frameAt(log.frameMs, t);
  if (k < 0) return [];
  const a0 = log.frameStart[k] ?? 0;
  const a1 = log.frameStart[k + 1] ?? 0;
  const hasNext = k + 1 < log.frameMs.length;
  const b1 = hasNext ? (log.frameStart[k + 2] ?? 0) : a1;
  const t0 = log.frameMs[k] ?? 0;
  const span = hasNext ? (log.frameMs[k + 1] ?? t0) - t0 : 1;
  const f = hasNext ? Math.min(1, (t - t0) / span) : 0;
  const out: PlacedAgent[] = [];
  let j = a1;
  for (let r = a0; r < a1; r++) {
    const agent = log.agent[r] as number;
    while (j < b1 && (log.agent[j] as number) < agent) j++;
    const x0 = log.xMm[r] as number;
    const y0 = log.yMm[r] as number;
    const lane = log.lane[r] as number;
    if (j < b1 && log.agent[j] === agent) {
      const x1 = log.xMm[j] as number;
      const y1 = log.yMm[j] as number;
      out.push({ agent, xMm: x0 + (x1 - x0) * f, yMm: y0 + (y1 - y0) * f, lane });
    } else {
      out.push({ agent, xMm: x0, yMm: y0, lane });
    }
  }
  return out;
}

/**
 * Records keyframes into a `TrackLog`, bounded by `capacity` rows. A fixed-step model
 * records a frame whenever `due(nowMs)`: every `sampleMs`, which is the asked interval
 * rounded to a whole number of steps, so frames never fall between steps.
 */
export class TrackRecorder {
  private readonly frameMs: number[] = [];
  private readonly frameStart: number[] = [0];
  private readonly agent: number[] = [];
  private readonly xMm: number[] = [];
  private readonly yMm: number[] = [];
  private readonly lane: number[] = [];
  private complete = true;
  private lastAgent = -1;

  readonly sampleMs: number;
  private readonly capacity: number;

  constructor(stepMs: number, sampleMs: number, capacity: number) {
    this.sampleMs = Math.max(1, Math.round(sampleMs / stepMs)) * stepMs;
    this.capacity = capacity;
  }

  /** Whether a frame belongs at model time `nowMs` (a multiple of the step). */
  due(nowMs: number): boolean {
    return nowMs % this.sampleMs === 0;
  }

  /** Starts a frame at `ms`; follow with `row` calls in ascending agent id, then `endFrame`. */
  beginFrame(ms: number): boolean {
    if (!this.complete) return false;
    this.frameMs.push(ms);
    this.lastAgent = -1;
    return true;
  }

  row(agent: number, x: number, y: number, lane: number): void {
    if (agent <= this.lastAgent) throw new Error("track rows must be in ascending agent order");
    this.lastAgent = agent;
    this.agent.push(agent);
    this.xMm.push(Math.round(x * 1000));
    this.yMm.push(Math.round(y * 1000));
    this.lane.push(lane);
  }

  endFrame(): void {
    if (this.agent.length > this.capacity) {
      // Drop the frame that overflowed: a reader then sees a clean prefix.
      const start = this.frameStart.at(-1) ?? 0;
      for (const c of [this.agent, this.xMm, this.yMm, this.lane]) c.length = start;
      this.frameMs.pop();
      this.complete = false;
      return;
    }
    this.frameStart.push(this.agent.length);
  }

  /** Frames with `fromMs <= frameMs <= toMs`. */
  read(fromMs = 0, toMs = Number.MAX_SAFE_INTEGER): TrackLog {
    const first = this.frameMs.findIndex((ms) => ms >= fromMs);
    const lo = first < 0 ? this.frameMs.length : first;
    let hi = lo;
    while (hi < this.frameMs.length && (this.frameMs[hi] ?? 0) <= toMs) hi++;
    const r0 = this.frameStart[lo] ?? 0;
    const r1 = this.frameStart[hi] ?? r0;
    return {
      fromMs,
      toMs: Math.max(fromMs, Math.min(toMs, this.frameMs.at(-1) ?? fromMs)),
      sampleMs: this.sampleMs,
      complete: this.complete,
      frameMs: this.frameMs.slice(lo, hi),
      frameStart: this.frameStart.slice(lo, hi + 1).map((s) => s - r0),
      agent: this.agent.slice(r0, r1),
      xMm: this.xMm.slice(r0, r1),
      yMm: this.yMm.slice(r0, r1),
      lane: this.lane.slice(r0, r1),
    };
  }
}
