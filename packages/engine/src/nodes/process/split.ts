import type { ObjectState } from "@torvel/contracts";
import type { EntityView, SimContext } from "../../context.ts";
import { Deque } from "../../deque.ts";
import type { EngineNodeOfKind } from "../../engine-model.ts";
import type { Entity } from "../../entity.ts";
import { either, type Waits } from "../../waits-for.ts";
import { FlowNode } from "../flow-node.ts";

/**
 * Turns each incoming entity into pieces that leave in order, and accepts the
 * next entity once every piece has left.
 */
abstract class PiecesNode extends FlowNode {
  protected readonly pieces = new Deque<Entity>();

  canAccept(): boolean {
    return this.pieces.length === 0;
  }

  protected accept(e: Entity): void {
    this.markEnter(e);
    this.cut(e);
    this.ctx.requestDispatch(this);
  }

  /** Puts `e`'s pieces in `pieces`, keeping occupancy and system counts right. */
  protected abstract cut(e: Entity): void;

  /** Replaces `e` with `pieces`, made by `make`; the first piece keeps the units `e` holds. */
  protected replace(e: Entity, count: number, make: (i: number) => Entity): void {
    const ctx = this.ctx;
    const held = ctx.holdings.detach([e]);
    ctx.retire(e);
    ctx.system.consumed++;
    ctx.system.created += count;
    for (let i = 0; i < count; i++) {
      const piece = make(i);
      piece.enteredAt = e.enteredAt;
      if (i === 0) ctx.holdings.attach(held, piece);
      this.pieces.pushBack(piece);
    }
    this.adjustOccupancy(count - 1);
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

  /** The first piece waits for room. */
  waitsFor(): Waits {
    return either(this.roomFor(this.pieces.peekFront()));
  }
}

/**
 * Replaces each incoming entity with `count` new entities that keep the
 * parent's creation time (and attributes, when the type is unchanged).
 */
export class SplitNode extends PiecesNode {
  private readonly spec: EngineNodeOfKind<"split">;

  constructor(ctx: SimContext, spec: EngineNodeOfKind<"split">) {
    super(ctx, spec.id, "split", false);
    this.spec = spec;
  }

  protected cut(e: Entity): void {
    this.replace(e, this.spec.count, () => {
      const piece = this.ctx.createEntity(this.spec.outputType, e.createdAt, this);
      if (piece.type === e.type) piece.attrs.splice(0, piece.attrs.length, ...e.attrs);
      return piece;
    });
    this.ctx.record("split", this.id, e);
  }
}

/**
 * Replaces an entity made by a Batch or an Assemble with its members, each
 * with its own type, attributes, creation time and members. An entity made of
 * nothing passes as it is.
 */
export class UnbatchNode extends PiecesNode {
  constructor(ctx: SimContext, spec: EngineNodeOfKind<"unbatch">) {
    super(ctx, spec.id, "unbatch", false);
  }

  protected cut(e: Entity): void {
    const members = e.members;
    if (members.length === 0) {
      this.pieces.pushBack(e);
      return;
    }
    this.replace(e, members.length, (i) => {
      const m = members[i] as Entity;
      const piece = this.ctx.createEntity(m.type, m.createdAt, this, m.members);
      piece.attrs.splice(0, piece.attrs.length, ...m.attrs);
      return piece;
    });
    this.ctx.record("unbatch", this.id, e);
  }
}
