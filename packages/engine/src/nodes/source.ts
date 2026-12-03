import type { AttributeValue, ObjectState } from "@unbuilt/contracts";
import { type EntityView, Phase, type SimContext } from "../context.ts";
import type { EngineNodeOfKind } from "../engine-model.ts";
import type { Entity } from "../entity.ts";
import type { Pcg32 } from "../rng.ts";
import { pickIndex, sampleTicks } from "../sampling.ts";
import { FlowNode } from "./flow-node.ts";

/**
 * Creates entities. While the downstream object refuses, the source holds the
 * entity and the arrival process pauses; the next interarrival time is sampled
 * when the held entity leaves.
 */
export class SourceNode extends FlowNode {
  private held: Entity | null = null;
  private created = 0;
  private readonly arrivals: Pcg32;
  private readonly assignRng: Pcg32;

  private readonly spec: EngineNodeOfKind<"source">;

  constructor(ctx: SimContext, spec: EngineNodeOfKind<"source">) {
    super(ctx, spec.id, "source", false);
    this.spec = spec;
    this.arrivals = ctx.stream(spec.id, "interarrival");
    this.assignRng = ctx.stream(spec.id, "assign");
  }

  canAccept(): boolean {
    return false;
  }

  protected accept(): void {}

  override start(): void {
    this.ctx.schedule(this.spec.startAt, Phase.Arrival, this.id, () => this.arrive());
  }

  private arrive(): void {
    const ctx = this.ctx;
    const e = ctx.createEntity(this.spec.entityType, ctx.now);
    for (const a of this.spec.assign) e.attrs[a.attribute] = this.assignValue(a.value);
    this.created++;
    ctx.system.arrivals++;
    ctx.record("arrive", this.id, e);
    this.markEnter(e);
    if (this.forward(e)) this.scheduleNext();
    else this.held = e;
  }

  private assignValue(v: EngineNodeOfKind<"source">["assign"][number]["value"]): AttributeValue {
    if (v.kind === "fixed") return v.value;
    return v.values[pickIndex(v.cumulative, this.assignRng.nextOpen01())] ?? v.values[0] ?? 0;
  }

  private scheduleNext(): void {
    if (this.spec.maxArrivals !== null && this.created >= this.spec.maxArrivals) return;
    const gap = sampleTicks(this.spec.interarrival, this.arrivals);
    this.ctx.schedule(gap, Phase.Arrival, this.id, () => this.arrive());
  }

  override dispatch(): void {
    const e = this.held;
    if (e === null || !this.forward(e)) return;
    this.held = null;
    this.scheduleNext();
  }

  state(): ObjectState {
    return this.held === null ? "idle" : "blocked";
  }

  contents(out: EntityView[]): void {
    if (this.held) out.push({ entity: this.held, activity: "blocked", progress: null });
  }

  capacity(): number | null {
    return 1;
  }
}
