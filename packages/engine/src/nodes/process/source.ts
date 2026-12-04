import type { ObjectState } from "@torvel/contracts";
import { type EntityView, Phase, type SimContext } from "../../context.ts";
import { Deque } from "../../deque.ts";
import type { EngineNodeOfKind } from "../../engine-model.ts";
import type { Entity } from "../../entity.ts";
import { MISSING } from "../../expr/index.ts";
import type { Pcg32 } from "../../rng.ts";
import { sampleTicks } from "../../sampling.ts";
import { either, type Waits } from "../../waits-for.ts";
import { FlowNode } from "../flow-node.ts";
import { assignedValue } from "./marks.ts";

/**
 * Creates entities. Entities the downstream object refuses wait inside the
 * source and leave in creation order. With `queueAtSource` arrivals continue
 * on schedule; with `pauseArrivals` at most one entity waits and the next
 * interarrival time is sampled only when it leaves.
 */
export class SourceNode extends FlowNode {
  private readonly waiting = new Deque<Entity>();
  private created = 0;
  private readonly arrivals: Pcg32;
  private readonly assignRng: Pcg32;

  private readonly spec: EngineNodeOfKind<"source">;
  /** A hybrid run creates this source's arrivals (`inject`); it schedules none itself. */
  private readonly driven: boolean;

  constructor(ctx: SimContext, spec: EngineNodeOfKind<"source">, driven = false) {
    super(ctx, spec.id, "source", false);
    this.spec = spec;
    this.driven = driven;
    this.arrivals = ctx.stream(spec.id, "interarrival");
    this.assignRng = ctx.stream(spec.id, "assign");
  }

  canAccept(): boolean {
    return false;
  }

  protected accept(): void {}

  override start(): void {
    if (this.driven) return;
    this.ctx.schedule(this.spec.startAt, Phase.Arrival, this, () => this.arrive());
  }

  /** One arrival now, for a driven source; returns the entity's id. */
  inject(): number {
    return this.arrive();
  }

  private arrive(): number {
    const ctx = this.ctx;
    const e = ctx.createEntity(this.spec.entityType, ctx.now, this);
    for (const a of this.spec.assign) {
      const value = assignedValue(a.value, this.assignRng, e, ctx.now);
      if (value !== MISSING) e.attrs[a.attribute] = value;
    }
    this.created++;
    ctx.system.arrivals++;
    ctx.record("arrive", this.id, e);
    this.markEnter(e);
    this.waiting.pushBack(e);
    this.release();
    if (this.spec.whenBlocked === "queueAtSource" || this.waiting.length === 0) this.scheduleNext();
    return e.id;
  }

  /** Sends waiting entities downstream in order until one is refused. */
  private release(): void {
    for (;;) {
      const e = this.waiting.peekFront();
      if (e === undefined || !this.forward(e)) return;
      this.waiting.popFront();
    }
  }

  private scheduleNext(): void {
    if (this.driven) return;
    if (this.spec.maxArrivals !== null && this.created >= this.spec.maxArrivals) return;
    const gap = sampleTicks(this.spec.interarrival, this.arrivals);
    this.ctx.schedule(gap, Phase.Arrival, this, () => this.arrive());
  }

  override dispatch(): void {
    if (this.waiting.length === 0) return;
    this.release();
    if (this.spec.whenBlocked === "pauseArrivals" && this.waiting.length === 0) this.scheduleNext();
  }

  state(): ObjectState {
    return this.waiting.length === 0 ? "idle" : "blocked";
  }

  contents(out: EntityView[]): void {
    for (const entity of this.waiting) out.push({ entity, activity: "blocked", progress: null });
  }

  protected remove(e: Entity): void {
    this.waiting.remove(e);
  }

  capacity(): number | null {
    return this.spec.whenBlocked === "pauseArrivals" ? 1 : null;
  }

  /**
   * Nothing waits for a source, but its first blocked entity waits for room: a walk of the
   * wait-for graph may start here.
   */
  waitsFor(): Waits {
    return either(this.roomFor(this.waiting.peekFront()));
  }
}
