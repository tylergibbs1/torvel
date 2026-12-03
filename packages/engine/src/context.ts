import type { EntityActivity, ObjectId, TraceKind } from "@unbuilt/contracts";
import type { Entity } from "./entity.ts";
import type { HeapEvent } from "./heap.ts";
import type { Pcg32 } from "./rng.ts";
import type { SystemStats } from "./system-stats.ts";

/**
 * Event phases: at equal times, lower phases run first, then insertion order.
 * Departures free capacity before failures/repairs/shift changes, which come
 * before new arrivals; dispatch (moving waiting entities on) runs last.
 */
export const Phase = { Departure: 0, Failure: 1, Arrival: 2, Dispatch: 3 } as const;
export type Phase = (typeof Phase)[keyof typeof Phase];

export interface SimEvent extends HeapEvent {
  /** Object or schedule that scheduled the event; used for livelock diagnostics. */
  readonly owner: string;
  readonly fire: () => void;
}

export interface EntityView {
  readonly entity: Entity;
  readonly activity: EntityActivity;
  readonly progress: number | null;
}

/** Something that can be told to retry pushing entities downstream. */
export interface Dispatchable {
  readonly id: ObjectId;
  dispatchPending: boolean;
  dispatch(): void;
}

/** What object behaviors may use from the running simulation. */
export interface SimContext {
  readonly now: number;
  readonly system: SystemStats;
  schedule(delay: number, phase: Phase, owner: string, fire: () => void): SimEvent;
  /** Schedule one dispatch for `node` at the current time (deduplicated). */
  requestDispatch(node: Dispatchable): void;
  stream(objectId: ObjectId, purpose: string): Pcg32;
  /** New entity with its type's default attributes; counts it into the system. */
  createEntity(type: number, createdAt: number, members?: readonly Entity[]): Entity;
  /** Removes an entity from the system population (sinks, batch inputs, split inputs). */
  retire(e: Entity): void;
  record(kind: TraceKind, objectId: ObjectId, entity: Entity | null): void;
}
