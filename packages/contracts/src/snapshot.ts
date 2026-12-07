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
 * A fluid object at one instant (docs/simulation-semantics.md, "Fluid and bulk"). Amounts are
 * base units (litres or kilograms): a tank's content, a pipe's line volume, a filler's or
 * discharger's amount still to go. `rate` is base units per second through the object (a tank:
 * in minus out). `slugs` lists a pipe line's products from the outlet back to the inlet, as
 * shares of the line.
 */
export const FluidView = z
  .object({
    /** The network's base unit: amounts in it, rates in it per second. */
    unit: z.enum(["L", "kg"]),
    amount: z.number().finite().nonnegative(),
    capacity: z.number().finite().positive().nullable(),
    rate: z.number().finite(),
    product: z.string().nullable(),
    slugs: z
      .array(z.object({ product: z.string(), share: z.number().min(0).max(1) }).strict())
      .optional(),
  })
  .strict();
export type FluidView = z.infer<typeof FluidView>;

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
          /** Fluid objects only. */
          fluid: FluidView.optional(),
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
  /** A vehicle or train took the entity on (object: the Fleet or Rail Transport). */
  "load",
  /** A vehicle or train set the entity down (object: the Fleet or Rail Transport). */
  "unload",
  /** A fleet's vehicle started charging (object: the fleet; no entity). */
  "chargeStart",
  "chargeEnd",
  /** A tank crossed one of its level thresholds (no entity). */
  "threshold",
  /** A valve's opening changed (no entity). */
  "valve",
  /** A train started a run (object: the train; no entity). */
  "trainDepart",
  /** A train stopped where its itinerary step sends it (object: the train). */
  "trainArrive",
  /** A train stopped at a red signal, its route not yet set (object: the train). */
  "trainHold",
  /** A train coupled standing cars, or left some standing (object: the train). */
  "couple",
  "decouple",
  /** A switch of the yard started to change position (object: the rail yard). */
  "switchThrow",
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
