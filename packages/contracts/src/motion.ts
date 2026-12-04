import { z } from "zod";
import { ObjectId } from "./ids.ts";

const Ms = z.number().int().nonnegative();
/** A time that has not happened yet (by `nowMs`): -1. */
const MaybeMs = z.number().int().min(-1);
const Index = z.number().int().nonnegative();

/**
 * Walks of resource units between places (a pool's home, the objects that take
 * it): walk `id[i]` of a unit of pool `places[pool[i]]` left `places[from[i]]` at
 * `startMs[i]` and reached `places[to[i]]` at `endMs[i]`. Each walk is known
 * whole when it starts, so a window lists those overlapping it, by id.
 */
export const MotionWalks = z
  .object({
    places: z.array(ObjectId),
    id: z.array(Index),
    pool: z.array(Index),
    from: z.array(Index),
    to: z.array(Index),
    startMs: z.array(Ms),
    endMs: z.array(Ms),
  })
  .strict()
  .refine(
    (w) => [w.pool, w.from, w.to, w.startMs, w.endMs].every((c) => c.length === w.id.length),
    { message: "every walk column must have one entry per walk" },
  );
export type MotionWalks = z.infer<typeof MotionWalks>;

/**
 * Where every entity was, as stays: entity `entity[i]` was inside object
 * `objects[object[i]]` from `inMs[i]` until `outMs[i]` (-1: still there at
 * `nowMs`). `doneMs[i]` is when its timed activity there (processing, travel,
 * delay) finished, -1 if it has not or the object has none; a stay with
 * `doneMs` set and a later `outMs` was blocked in between. `id[i]` numbers the
 * stay in the order it began, so a reader can merge windows by id: a stay read
 * while open is read again, closed, in a later window.
 *
 * Stays are recorded at event instants in integer ms, so the position of every
 * entity at any time up to `nowMs` follows exactly, the same way every time.
 * Entities in an object are ordered by `inMs`, then `id` (arrival order).
 */
export const MotionLog = z
  .object({
    fromMs: Ms,
    toMs: Ms,
    nowMs: Ms,
    /** False when stays were dropped because the recorder's bound was reached. */
    complete: z.boolean(),
    objects: z.array(ObjectId),
    id: z.array(Index),
    entity: z.array(Index),
    object: z.array(Index),
    inMs: z.array(Ms),
    doneMs: z.array(MaybeMs),
    outMs: z.array(MaybeMs),
    /** Walks of resource units; absent when no pool walks. */
    walks: MotionWalks.optional(),
  })
  .strict()
  .refine(
    (m) => [m.entity, m.object, m.inMs, m.doneMs, m.outMs].every((c) => c.length === m.id.length),
    { message: "every column must have one entry per stay" },
  )
  .refine((m) => m.object.every((o) => o < m.objects.length), {
    message: "object must index objects",
  })
  .refine(
    (m) =>
      m.id.every(
        (s, i) => i === 0 || (s > (m.id[i - 1] ?? s) && (m.inMs[i] ?? 0) >= (m.inMs[i - 1] ?? 0)),
      ),
    {
      message: "stays must be listed by id, and begin in time order",
    },
  );
export type MotionLog = z.infer<typeof MotionLog>;

/** Which stays to read, as command input fields: those overlapping `[fromMs, toMs]`. */
export const MotionWindowShape = {
  fromMs: Ms.default(0).describe("Start of the window, ms of model time."),
  toMs: Ms.optional().describe(
    "End of the window (inclusive), ms; default and maximum: the run's current time.",
  ),
};
