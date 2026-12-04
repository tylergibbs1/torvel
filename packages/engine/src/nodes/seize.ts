import type { ObjectState, PreemptionPolicy } from "@torvel/contracts";
import type { EntityView, SimContext } from "../context.ts";
import { Deque } from "../deque.ts";
import type { EngineNodeOfKind } from "../engine-model.ts";
import type { Entity } from "../entity.ts";
import { rankOf } from "../priority.ts";
import { FlowNode, finiteOrNull } from "./flow-node.ts";
import { EntityRequest, type SeizeOrigin } from "./holdings.ts";
import type { PoolRuntime } from "./pool.ts";
import type { Need, ResourceArbiter } from "./resource-arbiter.ts";

/**
 * Entities wait here, each with its own request, until one of the Seize's
 * sets is granted in full; they then hold the units and leave in the order
 * they were granted, as downstream accepts them.
 */
export class SeizeNode extends FlowNode implements SeizeOrigin {
  readonly sets: readonly (readonly Need[])[];
  readonly preemption: PreemptionPolicy;
  /** Entities still waiting for units, with their requests, in arrival order. */
  private readonly waiting = new Map<Entity, EntityRequest>();
  /** Entities holding their units, waiting to leave, in grant order. */
  private readonly granted = new Deque<Entity>();
  private blocked = false;

  private readonly spec: EngineNodeOfKind<"seize">;
  private readonly arbiter: ResourceArbiter;

  constructor(
    ctx: SimContext,
    spec: EngineNodeOfKind<"seize">,
    pools: readonly PoolRuntime[],
    arbiter: ResourceArbiter,
  ) {
    super(ctx, spec.id, "seize", true);
    this.spec = spec;
    this.arbiter = arbiter;
    this.preemption = spec.preemption;
    this.sets = spec.sets.map((set) =>
      set.map((n) => {
        const pool = pools[n.pool];
        if (pool === undefined) throw new Error(`${spec.id}: unknown pool index ${n.pool}`);
        return { pool, quantity: n.quantity };
      }),
    );
  }

  canAccept(): boolean {
    return this.waiting.size + this.granted.length < this.spec.capacity;
  }

  protected accept(e: Entity): void {
    const ctx = this.ctx;
    this.markEnter(e);
    ctx.record("enter", this.id, e);
    const rank = this.spec.priority === null ? 0 : rankOf(this.spec.priority, e);
    const since = ctx.now;
    const request = new EntityRequest(e, rank, since, this.sets, (index) => {
      this.waiting.delete(e);
      ctx.holdings.take(e, this.sets[index] ?? [], rank, since, this);
      ctx.record("seize", this.id, e);
      this.granted.pushBack(e);
      ctx.requestDispatch(this);
      ctx.changed(this);
    });
    this.waiting.set(e, request);
    this.arbiter.enqueue(request);
    this.arbiter.grant();
  }

  override dispatch(): void {
    let freed = false;
    for (;;) {
      const e = this.granted.peekFront();
      if (e === undefined) break;
      if (!this.forward(e)) {
        this.blocked = true;
        break;
      }
      this.granted.popFront();
      freed = true;
    }
    if (this.granted.length === 0) this.blocked = false;
    if (freed) this.wakeUpstream();
  }

  protected remove(e: Entity): void {
    const request = this.waiting.get(e);
    if (request === undefined) {
      this.granted.remove(e);
      return;
    }
    this.arbiter.dequeue(request);
    this.waiting.delete(e);
  }

  /** A full Seize blocks whatever feeds it. */
  override blocksUpstream(): boolean {
    return !this.canAccept();
  }

  state(): ObjectState {
    if (this.blocked && this.granted.length > 0) return "blocked";
    if (this.waiting.size > 0) return "waitingResource";
    return this.granted.length > 0 ? "busy" : "idle";
  }

  contents(out: EntityView[]): void {
    for (const entity of this.waiting.keys())
      out.push({ entity, activity: "waiting", progress: null });
    for (const entity of this.granted) out.push({ entity, activity: "blocked", progress: null });
  }

  capacity(): number | null {
    return finiteOrNull(this.spec.capacity);
  }
}
