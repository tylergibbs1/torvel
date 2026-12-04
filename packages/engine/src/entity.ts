import type { AttributeValue } from "@torvel/contracts";
import type { Holding, Reseize } from "./nodes/holdings.ts";
import type { Resident } from "./nodes/resident.ts";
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
  /** The object it is in; null before it enters one and after it leaves the system. */
  location: Resident | null;
  /** Units it took at Seize objects and still holds; null when none. */
  held: Holding[] | null;
  /** Units it lost to preemption and waits to get back; while any, it is frozen in place. */
  reseizing: Reseize[] | null;
  /** When it last passed each Measure start (node index → tick); null before any. */
  stamps: Map<number, number> | null;
}
