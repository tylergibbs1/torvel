import type { ObjectState } from "@torvel/contracts";
import type { SimContext } from "../../context.ts";
import type { EngineNodeOfKind } from "../../engine-model.ts";
import type { Entity } from "../../entity.ts";
import type { Waits } from "../../waits-for.ts";
import { FlowNode, holdsNothing } from "../flow-node.ts";

/** Removes entities from the system, recording completion (and cycle time) or scrap. */
export class SinkNode extends FlowNode {
  private readonly spec: EngineNodeOfKind<"sink">;

  constructor(ctx: SimContext, spec: EngineNodeOfKind<"sink">) {
    super(ctx, spec.id, "sink", false);
    this.spec = spec;
  }

  canAccept(): boolean {
    return true;
  }

  protected accept(e: Entity): void {
    const ctx = this.ctx;
    this.entered++;
    this.exited++;
    ctx.retire(e);
    if (this.spec.disposition === "completed") {
      ctx.system.completions++;
      ctx.system.cycleTime[e.type]?.add(ctx.now - e.createdAt);
      ctx.record("complete", this.id, e);
    } else {
      ctx.system.scrapped++;
      ctx.record("scrap", this.id, e);
    }
  }

  state(): ObjectState {
    return "idle";
  }

  contents(): void {}

  protected remove(e: Entity): never {
    holdsNothing(this, e);
  }

  capacity(): number | null {
    return null;
  }

  /** A sink takes every entity: nothing waits for it. */
  waitsFor(): Waits {
    return null;
  }
}
