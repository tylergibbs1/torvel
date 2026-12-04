import { z } from "zod";
import { StatisticId, StatisticResult } from "./analysis.ts";
import { EntityTypeId, ObjectId } from "./ids.ts";
import type { StationState } from "./metrics.ts";

/**
 * Every station state plus `idle`. The order is the history encoding (a state's
 * index is its code), so new states go at the end.
 */
const OBJECT_STATES = [
  "busy",
  "blocked",
  "starved",
  "waitingResource",
  "down",
  "offShift",
  "idle",
  "setup",
] as const satisfies readonly (StationState | "idle")[];
type MissingState = Exclude<StationState, (typeof OBJECT_STATES)[number]>;
const everyStationState: [MissingState] extends [never] ? true : MissingState = true;
void everyStationState;

export const ObjectState = z.enum(OBJECT_STATES);
export type ObjectState = z.infer<typeof ObjectState>;

export const EntityActivity = z.enum(["held", "waiting", "processing", "blocked", "moving"]);
export type EntityActivity = z.infer<typeof EntityActivity>;

/**
 * Renderer-facing view of the simulation at one instant. Reading it never
 * changes the simulation. `progress` is the completed fraction of the current
 * timed activity (processing, travel, delay), otherwise null.
 */
export const SimSnapshot = z
  .object({
    timeMs: z.number().int().nonnegative(),
    horizonMs: z.number().int().positive(),
    /** Statistics are collected from this time on; playback runs from 0 regardless. */
    warmupMs: z.number().int().nonnegative(),
    eventCount: z.number().int().nonnegative(),
    finished: z.boolean(),
    objects: z.record(
      ObjectId,
      z
        .object({
          state: ObjectState,
          occupancy: z.number().int().nonnegative(),
          capacity: z.number().int().positive().nullable(),
        })
        .strict(),
    ),
    entities: z.array(
      z
        .object({
          id: z.number().int().nonnegative(),
          type: EntityTypeId,
          objectId: ObjectId,
          activity: EntityActivity,
          progress: z.number().min(0).max(1).nullable(),
        })
        .strict(),
    ),
    /**
     * Each user statistic so far, over [warm-up, now]; absent during the warm-up and when the
     * model defines none.
     */
    statistics: z.record(StatisticId, StatisticResult).optional(),
  })
  .strict();
export type SimSnapshot = z.infer<typeof SimSnapshot>;

export const TraceKind = z.enum([
  "arrive",
  "enter",
  "start",
  "finish",
  "leave",
  "complete",
  "drop",
  "scrap",
  "batch",
  "split",
  "fail",
  "repair",
  "maintenanceStart",
  "maintenanceEnd",
  "setup",
  "shiftOn",
  "shiftOff",
  "seize",
  "release",
  "preempt",
  "match",
  "assemble",
  "unbatch",
  "gateOpen",
  "gateClose",
  "timeout",
  /** A fleet sent a vehicle for the entity (object: the Fleet Transport). */
  "dispatch",
  /** A vehicle took the entity on (object: the Fleet Transport). */
  "load",
  /** A vehicle set the entity down at the object it goes to (object: the Fleet Transport). */
  "unload",
  /** A fleet's vehicle started charging (object: the fleet; no entity). */
  "chargeStart",
  "chargeEnd",
]);
export type TraceKind = z.infer<typeof TraceKind>;

export const TraceEntry = z
  .object({
    timeMs: z.number().int().nonnegative(),
    kind: TraceKind,
    objectId: ObjectId,
    entityId: z.number().int().nonnegative().nullable(),
  })
  .strict();
export type TraceEntry = z.infer<typeof TraceEntry>;

/** `complete` is false when entries were dropped because the bound was reached. */
export const Trace = z
  .object({
    entries: z.array(TraceEntry),
    complete: z.boolean(),
    dropped: z.number().int().nonnegative(),
  })
  .strict();
export type Trace = z.infer<typeof Trace>;
