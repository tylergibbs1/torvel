import { z } from "zod";
import { Capacity } from "../capacity.ts";
import { Distribution } from "../distribution.ts";
import { ObjectId } from "../ids.ts";
import { Duration, Length, Speed } from "../units.ts";
import { base, HOLDS, objectFamily, TIMED } from "./common.ts";
import { Acceleration } from "./fleet.ts";

// The rail family: a yard of tracks and switches, trains of cars that run on it, and Rail
// Transports that load entities into cars and unload them. Behaviour is in
// docs/simulation-semantics.md, "Rail"; the full decision in docs/PLAN.md, "Rail".

/** An id inside one yard: a node, a track. */
const RailId = z
  .string()
  .regex(
    /^[a-z][a-z0-9_]{0,63}$/,
    'Rail ids are lowercase slugs: a letter, then letters, digits or "_"',
  );

const metres = z.number().finite().min(-100_000).max(100_000);

/** A point where tracks meet or end, in floor-plan metres. */
const RailNode = z.object({ id: RailId, x: metres, y: metres }).strict();
export type RailNode = z.infer<typeof RailNode>;

/**
 * A track between two nodes, and one signalling block: it holds at most one train. Its length
 * is the straight line between its nodes unless `length` says otherwise.
 */
const Track = z
  .object({ id: RailId, from: RailId, to: RailId, length: Length.optional() })
  .strict();
export type Track = z.infer<typeof Track>;

/**
 * A switch (turnout) at a node where three tracks meet. Trains pass between `toe` and `normal`
 * or between `toe` and `reverse`, never between the two branches. Changing the position takes
 * `throwTime`; `position` is where it stands when the run starts.
 */
const RailSwitch = z
  .object({
    node: RailId,
    toe: RailId,
    normal: RailId,
    reverse: RailId,
    throwTime: Duration.default({ value: 5, unit: "s" }),
    position: z.enum(["normal", "reverse"]).default("normal"),
  })
  .strict();
export type RailSwitch = z.infer<typeof RailSwitch>;

/**
 * A rail yard: its tracks, the nodes they join and the switches at three-track nodes. Each
 * track is one block with a signal at each end; signals show from block occupancy.
 */
const RailYard = z
  .object({
    ...base,
    kind: z.literal("railYard"),
    nodes: z.array(RailNode).min(2).max(2000),
    tracks: z.array(Track).min(1).max(2000),
    switches: z.array(RailSwitch).max(1000).default([]),
  })
  .strict();

/** A group of identical cars: each `length` long and carrying up to `capacity` entities. */
export const CarGroup = z
  .object({
    count: z.number().int().min(1).max(200),
    length: Length.default({ value: 15, unit: "m" }),
    capacity: z.number().int().min(0).max(10_000).default(1),
  })
  .strict();
export type CarGroup = z.infer<typeof CarGroup>;

/** The locomotive: its length, top speed, and the constant rates it speeds up and brakes at. */
const Locomotive = z
  .object({
    length: Length.default({ value: 20, unit: "m" }),
    speed: Speed,
    acceleration: Acceleration,
    deceleration: Acceleration,
  })
  .strict();
export type Locomotive = z.infer<typeof Locomotive>;

/**
 * One step of a train's itinerary, done in order.
 * `move`: run to `track` and stop with the leading end at its far end.
 * `load`: run to the Rail Transport's `loadTrack` and take its waiting entities into the cars
 * (`until: "full"` waits for more until every car is full; `"available"` leaves when none waits).
 * `unload`: run to its `unloadTrack` and set down every entity it loaded.
 * `wait`: stand for `time`.
 * `couple`: run up to the cars standing on `track` and couple them.
 * `decouple`: leave the `cars` farthest from the locomotive on its `side` standing where they are.
 */
export const TrainStep = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("move"), track: RailId }).strict(),
  z
    .object({
      kind: z.literal("load"),
      transport: ObjectId,
      until: z.enum(["full", "available"]).default("full"),
    })
    .strict(),
  z.object({ kind: z.literal("unload"), transport: ObjectId }).strict(),
  z.object({ kind: z.literal("wait"), time: Duration }).strict(),
  z.object({ kind: z.literal("couple"), track: RailId }).strict(),
  z
    .object({
      kind: z.literal("decouple"),
      cars: z.number().int().min(1).max(10_000),
      side: z.enum(["rear", "front"]).default("rear"),
    })
    .strict(),
]);
export type TrainStep = z.infer<typeof TrainStep>;

/**
 * A train on `yard`: a locomotive with its cars behind it. It starts on `start.track` with its
 * locomotive at the end by node `start.facing`, and runs its itinerary once, or over and over
 * with `repeat`.
 */
const Train = z
  .object({
    ...base,
    kind: z.literal("train"),
    yard: ObjectId,
    locomotive: Locomotive,
    cars: z.array(CarGroup).max(64).default([]),
    start: z.object({ track: RailId, facing: RailId }).strict(),
    itinerary: z.array(TrainStep).max(256).default([]),
    repeat: z.boolean().default(false),
  })
  .strict();

/**
 * Carries each entity from the object feeding it to the object it feeds by train: the entity
 * waits at `loadTrack` of `yard` until a train loads it, rides, and is set down at
 * `unloadTrack`. It stays inside, up to `capacity`, from arrival until the next object takes it.
 */
const RailTransport = z
  .object({
    ...base,
    kind: z.literal("railTransport"),
    yard: ObjectId,
    loadTrack: RailId,
    unloadTrack: RailId,
    capacity: Capacity.default({ kind: "unbounded" }),
    loadTime: Distribution.optional(),
    unloadTime: Distribution.optional(),
  })
  .strict();

const RAIL_TERMS =
  "General railway operations vocabulary (Pachl, Railway Operation and Control, 4th ed., 2018)";

export const RAIL_FAMILY = objectFamily({
  objects: [RailYard, Train, RailTransport],
  labels: {
    railYard: {
      label: "Rail Yard",
      summary: "Tracks between nodes, with switches and one signalled block per track.",
      aliases: ["rail yard", "railyard", "yard", "track", "tracks", "rail network", "railway"],
      basis: { kind: "precedent", source: RAIL_TERMS },
    },
    train: {
      label: "Train",
      summary: "A locomotive and cars that run an itinerary of moves, loads and waits on a yard.",
      aliases: ["train", "locomotive", "loco", "consist", "shunter"],
      basis: { kind: "precedent", source: RAIL_TERMS },
    },
    railTransport: {
      label: "Rail Transport",
      summary: "Holds entities until a train loads them, carries them and unloads them.",
      aliases: ["rail transport", "railtransport", "train load", "rail move", "rail carry"],
      basis: {
        kind: "precedent",
        source: `${RAIL_TERMS}; named like Fleet Transport, which moves an entity on a vehicle`,
      },
    },
  },
  metrics: { railYard: [], train: HOLDS, railTransport: TIMED },
});
