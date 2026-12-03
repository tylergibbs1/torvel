import type { AttributeValue } from "@unbuilt/contracts";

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
}
