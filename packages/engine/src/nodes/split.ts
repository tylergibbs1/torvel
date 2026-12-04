import type { ObjectState } from "@torvel/contracts";
import type { EntityView, SimContext } from "../context.ts";
import { Deque } from "../deque.ts";
import type { EngineNodeOfKind } from "../engine-model.ts";
import type { Entity } from "../entity.ts";
import { FlowNode } from "./flow-node.ts";

/**
 * Replaces each incoming entity with `count` new entities that keep the
 * parent's creation time (and attributes, when the type is unchanged).
 * Accepts the next entity once every piece has left.
 */
export class SplitNode extends FlowNode {
  private readonly pieces = new Deque<Entity>();

  private readonly spec: EngineNodeOfKind<"split">;

  constructor(ctx: SimContext, spec: EngineNodeOfKind<"split">) {
    super(ctx, spec.id, "split", false);
    this.spec = spec;
  }

  canAccept(): boolean {
    return this.pieces.length === 0;
  }

  protected accept(e: Entity): void {
    const ctx = this.ctx;
    this.markEnter(e);
    // The first piece keeps the units the parent holds.
    const held = ctx.holdings.detach([e]);
    ctx.retire(e);
    ctx.system.consumed++;
    ctx.system.created += this.spec.count;
    for (let i = 0; i < this.spec.count; i++) {
      const piece = ctx.createEntity(this.spec.outputType, e.createdAt, this);
      if (piece.type === e.type) piece.attrs.splice(0, piece.attrs.length, ...e.attrs);
      piece.enteredAt = e.enteredAt;
      if (i === 0) ctx.holdings.attach(held, piece);
      this.pieces.pushBack(piece);
    }
    this.adjustOccupancy(this.spec.count - 1);
    ctx.record("split", this.id, e);
    ctx.requestDispatch(this);
  }

  override dispatch(): void {
    let freed = false;
    for (;;) {
      const p = this.pieces.peekFront();
      if (p === undefined || !this.forward(p)) break;
      this.pieces.popFront();
      freed = true;
    }
    if (freed && this.pieces.length === 0) this.wakeUpstream();
  }

  state(): ObjectState {
    return this.pieces.length > 0 ? "blocked" : "idle";
  }

  contents(out: EntityView[]): void {
    for (const entity of this.pieces) out.push({ entity, activity: "waiting", progress: null });
  }

  protected remove(e: Entity): void {
    this.pieces.remove(e);
  }

  capacity(): number | null {
    return null;
  }
}
