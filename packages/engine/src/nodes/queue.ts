import type { ObjectState } from "@unbuilt/contracts";
import type { EntityView, SimContext } from "../context.ts";
import { Deque } from "../deque.ts";
import type { EngineNodeOfKind } from "../engine-model.ts";
import type { Entity } from "../entity.ts";
import { FlowNode, finiteOrNull } from "./flow-node.ts";

/** Buffer releasing entities FIFO or LIFO when downstream accepts. */
export class QueueNode extends FlowNode {
  private readonly items = new Deque<Entity>();
  private blocked = false;

  private readonly spec: EngineNodeOfKind<"queue">;

  constructor(ctx: SimContext, spec: EngineNodeOfKind<"queue">) {
    super(ctx, spec.id, "queue", true);
    this.spec = spec;
  }

  canAccept(): boolean {
    return this.items.length < this.spec.capacity;
  }

  protected accept(e: Entity): void {
    this.markEnter(e);
    this.items.pushBack(e);
    this.ctx.record("enter", this.id, e);
    this.ctx.requestDispatch(this);
  }

  override dispatch(): void {
    const lifo = this.spec.discipline === "lifo";
    let freed = false;
    for (;;) {
      const e = lifo ? this.items.peekBack() : this.items.peekFront();
      if (e === undefined) break;
      const enteredAt = e.enteredAt;
      if (!this.forward(e)) {
        this.blocked = true;
        break;
      }
      if (lifo) this.items.popBack();
      else this.items.popFront();
      this.ctx.system.queueWait.add(this.ctx.now - enteredAt);
      freed = true;
    }
    if (this.items.length === 0) this.blocked = false;
    if (freed) this.wakeUpstream();
  }

  /** A queue's load includes the station it feeds, so an idle station attracts work. */
  override load(): number {
    return this.occupancyNow + (this.downstream?.occupancyNow ?? 0);
  }

  /**
   * A queue holding work is "busy" (its occupancy is the signal). It is "blocked"
   * only when its head was refused by a downstream object that is itself blocking,
   * never merely because the next station is busy, down or off shift.
   */
  state(): ObjectState {
    if (this.items.length === 0) return "idle";
    return this.blocked && this.downstream?.blocksUpstream() === true ? "blocked" : "busy";
  }

  /** A full queue blocks whatever feeds it. */
  override blocksUpstream(): boolean {
    return !this.canAccept();
  }

  contents(out: EntityView[]): void {
    for (const entity of this.items) out.push({ entity, activity: "waiting", progress: null });
  }

  capacity(): number | null {
    return finiteOrNull(this.spec.capacity);
  }
}
