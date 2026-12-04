import type { AttributeValue } from "@torvel/contracts";
import type { WaitList } from "./wait-list.ts";

/** A unit flowing through the model. Identity is stable for its whole life. */
export interface Entity {
  readonly id: number;
  readonly type: number;
  /** Creation tick; batches take their oldest member's, split pieces their parent's. */
  readonly createdAt: number;
  readonly attrs: AttributeValue[];
  readonly members: readonly Entity[];
  /** Tick it entered its current object. */
  enteredAt: number;
  /** Pending router decisions (router node index → chosen target), cleared on arrival. */
  routes: Map<number, number> | null;
  /** Tick it was first refused since entering its current object; null while not refused. */
  blockedSince: number | null;
  /** Wait lists it is offered in (a shortest-queue router offers it to every target). */
  offeredAt: WaitList[] | null;
}
