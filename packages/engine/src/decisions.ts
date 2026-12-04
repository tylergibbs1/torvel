import type { ObjectId } from "@torvel/contracts";
import type { Dispatchable } from "./context.ts";
import type { Entity } from "./entity.ts";

/** A router or fleet waiting for an outside policy's choice for `entity`. */
export interface DecisionRequest {
  readonly router: Decider;
  readonly from: Dispatchable;
  readonly entity: Entity;
}

/**
 * The side of a decision that applies it: an external router (options: its targets) or a fleet
 * with external dispatch (options: its vehicles, each with its `vehicle` number).
 */
export interface Decider {
  readonly id: ObjectId;
  readonly options: readonly {
    readonly id: ObjectId;
    /** 1-based vehicle number, when the options are a fleet's vehicles. */
    readonly vehicle?: number;
    load(): number;
    canAccept(e: Entity): boolean;
  }[];
  choose(request: DecisionRequest, option: number): void;
  /** Empty drive seconds of a free vehicle to the request's pickup (fleets only). */
  travelSeconds?(request: DecisionRequest, option: number): number | null;
}

/** Decisions asked for and not yet made, oldest first; one per router and entity. */
export class DecisionQueue {
  private readonly pending: DecisionRequest[] = [];

  ask(request: DecisionRequest): void {
    const known = this.pending.some(
      (p) => p.router === request.router && p.entity === request.entity,
    );
    if (!known) this.pending.push(request);
  }

  get head(): DecisionRequest | undefined {
    return this.pending[0];
  }

  /** Applies `option` to the oldest request. The caller checks there is one. */
  answer(option: number): void {
    const head = this.pending.shift();
    head?.router.choose(head, option);
  }
}
