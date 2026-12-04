import type { Entity } from "../entity.ts";
import type { WaitsFor } from "../waits-for.ts";

/**
 * What preemption needs from the object an entity is in. Every flow object
 * implements it, so an entity holding units can be preempted wherever it is,
 * and named as the holder of those units in the wait-for graph.
 */
export interface Resident extends WaitsFor {
  readonly id: string;
  /** `e` lost units it needs: its timed activity here stops and it cannot leave until `thaw`. */
  freeze(e: Entity): void;
  /** `e` has its units again: its activity resumes and it may leave. */
  thaw(e: Entity): void;
  /** Takes `e` out of this object at once and out of the system, counted as scrapped. */
  evict(e: Entity): void;
}
