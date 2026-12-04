import type { ObjectState, PreemptionPolicy } from "@torvel/contracts";
import type { EntityView, SimContext, SimEvent } from "../../context.ts";
import { Deque } from "../../deque.ts";
import type { EngineNodeOfKind } from "../../engine-model.ts";
import type { Entity } from "../../entity.ts";
import { rankOf } from "../../priority.ts";
import { either, type Waits } from "../../waits-for.ts";
import { FlowNode, finiteOrNull } from "../flow-node.ts";
import { EntityRequest, type SeizeOrigin } from "../holdings.ts";
import type { PoolRuntime } from "../pool.ts";
import { type Need, type ResourceArbiter, shortOf } from "../resource-arbiter.ts";

/**
 * Entities wait here, each with its own request, until one of the Seize's
 * sets is granted in full; they then hold the units and leave in the order
 * they were granted, as downstream accepts them. Units of a walking pool walk
 * to the Seize first; the entity waits for the last one to arrive.
 */
export class SeizeNode extends FlowNode implements SeizeOrigin {
  readonly sets: readonly (readonly Need[])[];
  readonly preemption: PreemptionPolicy;
  /** Entities still waiting for units, with their requests, in arrival order. */
  private readonly waiting = new Map<Entity, EntityRequest>();
  /** Entities holding units that are still walking here, with the arrival of the last. */
  private readonly arriving = new Map<Entity, SimEvent>();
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
    return this.waiting.size + this.arriving.size + this.granted.length < this.spec.capacity;
  }

  protected accept(e: Entity): void {
    const ctx = this.ctx;
    this.markEnter(e);
    ctx.record("enter", this.id, e);
    const rank = this.spec.priority === null ? 0 : rankOf(this.spec.priority, e);
    const since = ctx.now;
    const request = new EntityRequest(e, rank, since, this.sets, (index) => {
      this.waiting.delete(e);
      ctx.record("seize", this.id, e);
      const arrival = ctx.holdings.seize(e, this.sets[index] ?? [], rank, since, this, () => {
        this.arriving.delete(e);
        this.ready(e);
      });
      if (arrival !== null) this.arriving.set(e, arrival);
      ctx.changed(this);
    });
    this.waiting.set(e, request);
    this.arbiter.enqueue(request);
    this.arbiter.grant();
    if (this.waiting.has(e)) ctx.stalled(this);
  }

  /** `e` has its units here and may leave. */
  private ready(e: Entity): void {
    this.granted.pushBack(e);
    this.ctx.requestDispatch(this);
    this.ctx.changed(this);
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
    const walk = this.arriving.get(e);
    if (walk !== undefined) {
      walk.cancelled = true;
      this.arriving.delete(e);
      return;
    }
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
    if (this.waiting.size + this.arriving.size > 0) return "waitingResource";
    return this.granted.length > 0 ? "busy" : "idle";
  }

  contents(out: EntityView[]): void {
    for (const entity of [...this.waiting.keys(), ...this.arriving.keys()])
      out.push({ entity, activity: "waiting", progress: null });
    for (const entity of this.granted) out.push({ entity, activity: "blocked", progress: null });
  }

  capacity(): number | null {
    return finiteOrNull(this.spec.capacity);
  }

  /**
   * Room frees only when the first granted entity leaves: it waits for room for that one, or,
   * with none granted, for the units its entities lack. Units still walking here can move it.
   */
  waitsFor(): Waits {
    if (this.arriving.size > 0) return null;
    const head = this.granted.peekFront();
    if (head !== undefined) return either(this.roomFor(head));
    return this.waiting.size === 0 ? null : either(...this.sets.map(shortOf));
  }
}
