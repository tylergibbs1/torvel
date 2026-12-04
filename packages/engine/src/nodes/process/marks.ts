import type { AttributeValue, ObjectMetrics } from "@torvel/contracts";
import type { SimContext } from "../../context.ts";
import type { EngineAssignment, EngineNodeOfKind } from "../../engine-model.ts";
import type { Entity } from "../../entity.ts";
import { attributeValue, MISSING } from "../../expr/index.ts";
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

  /** Values are computed for every entity, whether or not its type has the attribute, so streams stay aligned. */
  protected override reached(e: Entity): void {
    for (const a of this.spec.assign) {
      const value = assignedValue(a.value, this.rng, e, this.ctx.now);
      const at = a.attributeIndexByType[e.type];
      if (at !== null && at !== undefined && value !== MISSING) e.attrs[at] = value;
    }
  }

  protected passed(): void {}
}

/** The value an assignment gives `e`: fixed, drawn from its choices, or computed (maybe missing). */
export function assignedValue(
  v: EngineAssignment["value"],
  rng: Pcg32,
  e: Entity,
  now: number,
): AttributeValue | typeof MISSING {
  switch (v.kind) {
    case "fixed":
      return v.value;
    case "choice":
      return v.values[pickIndex(v.cumulative, rng.nextOpen01())] ?? v.values[0] ?? 0;
    case "expression":
      return attributeValue(v.field, { entity: e, now, rng });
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
