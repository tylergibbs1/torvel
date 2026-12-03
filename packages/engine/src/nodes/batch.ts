import type { ObjectState } from "@unbuilt/contracts";
import type { EntityView, SimContext } from "../context.ts";
import type { EngineNodeOfKind } from "../engine-model.ts";
import type { Entity } from "../entity.ts";
import { FlowNode } from "./flow-node.ts";

/**
 * Collects `size` entities, then replaces them with one batch entity (created
 * at the oldest member's creation time). Accepts nothing while a formed batch
 * waits to leave.
 */
export class BatchNode extends FlowNode {
  private members: Entity[] = [];
  private formed: Entity | null = null;

  private readonly spec: EngineNodeOfKind<"batch">;

  constructor(ctx: SimContext, spec: EngineNodeOfKind<"batch">) {
    super(ctx, spec.id, "batch", false);
    this.spec = spec;
  }

  canAccept(): boolean {
    return this.formed === null && this.members.length < this.spec.size;
  }

  protected accept(e: Entity): void {
    const ctx = this.ctx;
    this.markEnter(e);
    this.members.push(e);
    if (this.members.length < this.spec.size) return;
    const members = this.members;
    this.members = [];
    let oldest = Number.POSITIVE_INFINITY;
    for (const m of members) {
      oldest = Math.min(oldest, m.createdAt);
      ctx.retire(m);
    }
    ctx.system.consumed += members.length;
    ctx.system.created++;
    const batch = ctx.createEntity(this.spec.outputType, oldest, members);
    batch.enteredAt = ctx.now;
    this.occupancy.add(ctx.now, 1 - members.length);
    this.formed = batch;
    ctx.record("batch", this.id, batch);
    ctx.requestDispatch(this);
  }

  override dispatch(): void {
    const b = this.formed;
    if (b === null || !this.forward(b)) return;
    this.formed = null;
    this.wakeUpstream();
  }

  state(): ObjectState {
    if (this.formed !== null) return "blocked";
    return this.members.length > 0 ? "busy" : "idle";
  }

  contents(out: EntityView[]): void {
    for (const entity of this.members) out.push({ entity, activity: "waiting", progress: null });
    if (this.formed) out.push({ entity: this.formed, activity: "blocked", progress: null });
  }

  capacity(): number | null {
    return this.spec.size;
  }
}
