import type { ObjectId } from "@torvel/contracts";
import type { Dispatchable } from "./context.ts";
import type { Entity } from "./entity.ts";

/** A router waiting for an outside policy to pick the target of `entity`. */
export interface DecisionRequest {
  readonly router: Decider;
  readonly from: Dispatchable;
  readonly entity: Entity;
}

/** The router side of a decision: its targets, and how to apply a choice. */
export interface Decider {
  readonly id: ObjectId;
  readonly options: readonly {
    readonly id: ObjectId;
    load(): number;
    canAccept(e: Entity): boolean;
  }[];
  choose(request: DecisionRequest, option: number): void;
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
