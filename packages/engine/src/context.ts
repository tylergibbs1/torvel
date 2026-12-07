import type {
  EntityActivity,
  ObjectId,
  ObjectState,
  RailBlockState,
  RailPose,
  TraceKind,
} from "@torvel/contracts";
import type { DecisionQueue } from "./decisions.ts";
import type { Entity } from "./entity.ts";
import type { HeapEvent } from "./heap.ts";
import type { HoldingLedger } from "./nodes/holdings.ts";
import type { Resident } from "./nodes/resident.ts";
import type { Pcg32 } from "./rng.ts";
import type { SystemStats } from "./system-stats.ts";
import type { Mover, WaitsFor } from "./waits-for.ts";

/**
 * Event phases: at equal times, lower phases run first, then insertion order.
 * Departures free capacity before failures/repairs/shift changes, which come
 * before new arrivals; dispatch (moving waiting entities on) runs last.
 */
export const Phase = { Departure: 0, Failure: 1, Arrival: 2, Dispatch: 3 } as const;
export type Phase = (typeof Phase)[keyof typeof Phase];

/**
 * An object or schedule that schedules events. As a `Mover` it names the waiters its events
 * may move, so the wait-for graph rechecks them after each one and never calls a loop dead
 * while one is pending.
 */
export interface EventOwner extends Mover {
  readonly id: string;
  /**
   * The object's slot in the history recorder, or NOT_RECORDED (history off,
   * or not an object). Set once by the recorder; lets it find a changed
   * object without a lookup.
   */
  historySlot: number;
}

export const NOT_RECORDED = -1;

/** The part of a walk's way a unit covers: from `fromShare` to `toShare` of it (0..1). */
export interface WalkPart {
  readonly fromShare: number;
  readonly toShare: number;
}

export const WHOLE_WALK: WalkPart = { fromShare: 0, toShare: 1 };

/** The motion log's `unit` of a stay on no fleet vehicle. */
export const NO_UNIT = -1;

export interface SimEvent extends HeapEvent {
  /** Who scheduled the event: marked as changed by it, and named in livelock diagnostics. */
  readonly owner: EventOwner;
  readonly fire: () => void;
}

export interface EntityView {
  readonly entity: Entity;
  readonly activity: EntityActivity;
  readonly progress: number | null;
}

/** Something that can be told to retry pushing entities downstream. */
export interface Dispatchable extends EventOwner {
  readonly id: ObjectId;
  dispatchPending: boolean;
  dispatch(): void;
}

/** What object behaviors may use from the running simulation. */
export interface SimContext {
  readonly now: number;
  readonly system: SystemStats;
  /** Units entities took at Seize objects. */
  readonly holdings: HoldingLedger;
  schedule(delay: number, phase: Phase, owner: EventOwner, fire: () => void): SimEvent;
  /** Schedule one dispatch for `node` at the current time (deduplicated). */
  requestDispatch(node: Dispatchable): void;
  stream(objectId: ObjectId, purpose: string): Pcg32;
  /** Where external routers ask for decisions; null when no policy is attached (they route round-robin). */
  readonly decisions: DecisionQueue | null;
  /** New entity inside `at`, with its type's default attributes; counts it into the system. */
  createEntity(type: number, createdAt: number, at: Resident, members?: readonly Entity[]): Entity;
  /**
   * Removes an entity from the system population (sinks, batch inputs, split
   * inputs); it gives back every unit it still holds.
   */
  retire(e: Entity): void;
  record(kind: TraceKind, objectId: ObjectId, entity: Entity | null): void;
  /** `objectId` took `e` (motion recording), on fleet vehicle `unit` if any; never affects the simulation. */
  entered(objectId: ObjectId, e: Entity, unit?: number): void;
  /** `e` is in slot `spot` of `objectId` (a rack's address order), -1 none (motion recording). */
  placed(objectId: ObjectId, e: Entity, spot: number): void;
  /**
   * Device `unit` of `objectId` (a crane, a lift cabin) moves from `from` to `to`, in the object's
   * own metres (along, across, up), over the next `ticks` (motion recording).
   */
  moved(
    objectId: ObjectId,
    unit: number,
    from: readonly [number, number, number],
    to: readonly [number, number, number],
    ticks: number,
  ): void;
  /**
   * `objectId` accepted `e` from upstream (`FlowNode.receive`, the one path every offer takes),
   * after it took it. Feeds user tallies; never affects the simulation.
   */
  accepted(objectId: ObjectId, e: Entity): void;
  /**
   * A unit of `pool` walks from `from` to `to` for `ticks` from now (motion recording), over
   * `part` of the way (shares 0..1, the whole way by default). The walk's id, or null when
   * motion is not recorded.
   */
  walked(
    pool: ObjectId,
    from: string,
    to: string,
    ticks: number,
    part?: WalkPart,
    unit?: number,
  ): number | null;
  /** Walk `id` ends `ticks` from now, `toShare` of the way along, instead of as recorded. */
  cutWalk(id: number, ticks: number, toShare: number): void;
  /** A train or standing cut takes a new pose, or a block a new state, now (motion recording). */
  railMoved(pose: Omit<RailPose, "atMs">): void;
  railBlock(block: Omit<RailBlockState, "atMs">): void;
  /**
   * `object`'s state or occupancy may have changed outside an event it owns
   * (events mark their owner already). Lets history recording look only at
   * objects that changed; never affects the simulation.
   */
  changed(object: Observed): void;
  /**
   * `w` refused an offer or took an entity, in another object's event. When the instant ends the
   * wait-for graph checks it. Only FlowNode reports this (lint/no-hand-reported-stall.grit):
   * events report their owners' waiters on their own.
   */
  stalled(w: WaitsFor): void;
}

/** Anything with a state and an occupancy that history records: flow nodes and resource pools. */
export interface Observed extends EventOwner {
  readonly id: ObjectId;
  readonly occupancyNow: number;
  state(): ObjectState;
}
