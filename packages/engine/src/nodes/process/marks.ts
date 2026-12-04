import type { AttributeValue, ObjectMetrics } from "@torvel/contracts";
import type { SimContext } from "../../context.ts";
import type { EngineNodeOfKind } from "../../engine-model.ts";
import type { Entity } from "../../entity.ts";
import type { Pcg32 } from "../../rng.ts";
import { pickIndex } from "../../sampling.ts";
import { SampleAccumulator } from "../../stats.ts";
import { MS_TO_S } from "../flow-node.ts";
import { PassThroughNode } from "../pass-through.ts";

/** Sets attributes when an entity first reaches it on a visit, so the next object sees them. */
export class AssignNode extends PassThroughNode {
  private readonly rng: Pcg32;
  private readonly spec: EngineNodeOfKind<"assign">;

  constructor(ctx: SimContext, spec: EngineNodeOfKind<"assign">) {
    super(ctx, spec.id, "assign", false);
    this.spec = spec;
    this.rng = ctx.stream(spec.id, "assign");
  }

  protected override reached(e: Entity): void {
    for (const a of this.spec.assign) {
      const value = this.value(a.value);
      const at = a.attributeIndexByType[e.type];
      if (at !== null && at !== undefined) e.attrs[at] = value;
    }
  }

  protected passed(): void {}

  /** Sampled for every entity, whether or not its type has the attribute, so streams stay aligned. */
  private value(v: EngineNodeOfKind<"assign">["assign"][number]["value"]): AttributeValue {
    if (v.kind === "fixed") return v.value;
    return v.values[pickIndex(v.cumulative, this.rng.nextOpen01())] ?? v.values[0] ?? 0;
  }
}

/** Stamps the time an entity passes, under this node's index. */
export class MeasureStartNode extends PassThroughNode {
  private readonly index: number;

  constructor(ctx: SimContext, index: number, spec: EngineNodeOfKind<"measureStart">) {
    super(ctx, spec.id, "measureStart", false);
    this.index = index;
  }

  protected passed(e: Entity): void {
    e.stamps ??= new Map();
    e.stamps.set(this.index, this.ctx.now);
  }
}

/** Records the time since an entity last passed any of its Measure starts. */
export class MeasureEndNode extends PassThroughNode {
  private readonly measured = new SampleAccumulator();
  private readonly spec: EngineNodeOfKind<"measureEnd">;

  constructor(ctx: SimContext, spec: EngineNodeOfKind<"measureEnd">) {
    super(ctx, spec.id, "measureEnd", false);
    this.spec = spec;
  }

  protected passed(e: Entity): void {
    let latest: number | undefined;
    for (const s of this.spec.starts) {
      const at = e.stamps?.get(s);
      if (at !== undefined && (latest === undefined || at > latest)) latest = at;
    }
    if (latest !== undefined) this.measured.add(this.ctx.now - latest);
  }

  override resetStats(t: number): void {
    super.resetStats(t);
    this.measured.reset();
  }

  override metrics(now: number, windowMs: number): ObjectMetrics {
    return { ...super.metrics(now, windowMs), measured: this.measured.stat(MS_TO_S) };
  }
}
