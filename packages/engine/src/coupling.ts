import type { ObjectId } from "@torvel/contracts";
import type { Simulation, SimulationOptions } from "./simulation.ts";

/**
 * How a hybrid run (docs/hybrid-time.md) reaches into the engine. Without a coupling
 * the engine runs exactly as before; with one, the listed sources create entities only
 * when told to, and the caller hears about every entity that leaves through a sink.
 */
export interface Coupling {
  /** Sources that never schedule their own arrivals; `inject` creates their entities. */
  readonly drivenSources: readonly ObjectId[];
  /**
   * An entity left through `sink`. `entities` is its id and the ids of every entity
   * batched into it. Observing only: it must not change the simulation.
   */
  readonly onLeave?: (
    sink: ObjectId,
    disposition: "complete" | "scrap",
    entities: readonly number[],
  ) => void;
}

/** A simulation stepped one instant at a time by the hybrid runner. */
export interface CoupledSimulation extends Simulation {
  /** Time of the next pending event before the horizon, or undefined. */
  nextEventTime(): number | undefined;
  /** Processes every event at or before `time` (including ones they schedule at `time`); the clock stays at `time`. */
  runThrough(time: number): void;
  /** Entities in the system now, or in one object (units in use, for a resource pool). */
  occupancy(object?: ObjectId): number;
  /** Creates one arrival at a driven source now; returns the new entity's id. */
  inject(source: ObjectId): number;
}

export type CoupledOptions = SimulationOptions & { readonly coupling: Coupling };
