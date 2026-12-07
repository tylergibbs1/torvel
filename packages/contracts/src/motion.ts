import { z } from "zod";
import { ObjectId } from "./ids.ts";

const Ms = z.number().int().nonnegative();
/** A time that has not happened yet (by `nowMs`): -1. */
const MaybeMs = z.number().int().min(-1);
const Index = z.number().int().nonnegative();

/**
 * Walks of resource units between places (a pool's home, the objects that take
 * it): walk `id[i]` of a unit of pool `places[pool[i]]` left `places[from[i]]` at
 * `startMs[i]` and reached `places[to[i]]` at `endMs[i]`. A vehicle sent elsewhere
 * mid-drive covers part of a way: from `fromShare[i]` to `toShare[i]` of it (0..1;
 * the columns are absent when every walk covers its whole way). A walk is known
 * when it starts and only ever cut short at that instant, so a window lists those
 * overlapping it, by id, and a later read of an id replaces an earlier one.
 */
const Share = z.number().min(0).max(1);
export const MotionWalks = z
  .object({
    places: z.array(ObjectId),
    id: z.array(Index),
    pool: z.array(Index),
    from: z.array(Index),
    to: z.array(Index),
    startMs: z.array(Ms),
    endMs: z.array(Ms),
    fromShare: z.array(Share).optional(),
    toShare: z.array(Share).optional(),
    /** Which vehicle of a fleet walked (1-based); absent when no walk is a fleet's. */
    unit: z.array(z.number().int().min(0)).optional(),
  })
  .strict()
  .refine(
    (w) =>
      [w.pool, w.from, w.to, w.startMs, w.endMs, w.fromShare, w.toShare, w.unit].every(
        (c) => c === undefined || c.length === w.id.length,
      ),
    { message: "every walk column must have one entry per walk" },
  );
export type MotionWalks = z.infer<typeof MotionWalks>;

const Metres = z.number().finite();

/**
 * Trains and standing cars on rail yards. A pose holds from `atMs` until the next pose with the
 * same `key` (a train's id, or `<train>:cut<n>` for cars it left standing): its vehicles lie
 * along `path` (directed tracks of `yard`, `id>` from the track's `from` node, `id<` back),
 * rear first, the front `front` metres from the path's start, moving by `phases` (constant
 * acceleration from `atMs + at` ms; the last phase ends at rest). `gone`: coupled away.
 */
export const MotionRail = z
  .object({
    poses: z.array(
      z
        .object({
          key: z.string().min(1).max(160),
          yard: ObjectId,
          atMs: Ms,
          path: z.array(z.string().regex(/^[a-z][a-z0-9_]*[<>]$/)),
          vehicles: z.array(
            z.object({ metres: Metres, loco: z.boolean(), loaded: Index }).strict(),
          ),
          front: Metres,
          phases: z.array(z.object({ at: Metres, x: Metres, v: Metres, a: Metres }).strict()),
          gone: z.boolean(),
        })
        .strict(),
    ),
    /** Block states from `atMs`: a signal at a block's entry shows red while it is occupied. */
    blocks: z.array(
      z
        .object({
          yard: ObjectId,
          track: z.string(),
          atMs: Ms,
          state: z.enum(["free", "reserved", "occupied"]),
        })
        .strict(),
    ),
  })
  .strict();
export type MotionRail = z.infer<typeof MotionRail>;
export type RailPose = MotionRail["poses"][number];
export type RailBlockState = MotionRail["blocks"][number];

/**
 * Moves of devices (crane bridges with their trolley and hook, lift cabins): move `id[i]` of unit
 * `unit[i]` of object `objects[object[i]]` (the log's objects) went from (`fromX`, `fromY`,
 * `fromZ`) to (`toX`, `toY`, `toZ`) over `[startMs[i], endMs[i]]`, in the object's own metres:
 * along, across, up. Between moves a unit stands where its last move ended.
 */
export const MotionDevices = z
  .object({
    id: z.array(Index),
    object: z.array(Index),
    unit: z.array(Index),
    startMs: z.array(Ms),
    endMs: z.array(Ms),
    fromX: z.array(z.number().finite()),
    fromY: z.array(z.number().finite()),
    fromZ: z.array(z.number().finite()),
    toX: z.array(z.number().finite()),
    toY: z.array(z.number().finite()),
    toZ: z.array(z.number().finite()),
  })
  .strict()
  .refine(
    (d) =>
      [d.object, d.unit, d.startMs, d.endMs, d.fromX, d.fromY, d.fromZ, d.toX, d.toY, d.toZ].every(
        (c) => c.length === d.id.length,
      ),
    { message: "every device column must have one entry per move" },
  );
export type MotionDevices = z.infer<typeof MotionDevices>;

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
    /**
     * The vehicle a stay in a fleet rides on (its `unit` in walks), -1 for every other stay;
     * absent when no entity rode a vehicle.
     */
    unit: z.array(z.number().int().min(-1)).optional(),
    /** Walks of resource units; absent when no pool walks. */
    walks: MotionWalks.optional(),
    /** The slot each stay took inside its object (a rack's address order), -1 none; absent when no object has slots. */
    spot: z.array(z.number().int().min(-1)).optional(),
    /** Device moves; absent when no object has devices. */
    devices: MotionDevices.optional(),
    /** Trains and block states; absent when the model has no rail yard. */
    rail: MotionRail.optional(),
  })
  .strict()
  .refine(
    (m) =>
      [m.entity, m.object, m.inMs, m.doneMs, m.outMs, m.spot, m.unit].every(
        (c) => c === undefined || c.length === m.id.length,
      ),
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
