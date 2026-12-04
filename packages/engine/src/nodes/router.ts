import type { ObjectState } from "@torvel/contracts";
import type { Dispatchable, SimContext } from "../context.ts";
import type { EngineNodeOfKind, EngineRouterRule } from "../engine-model.ts";
import type { Entity } from "../entity.ts";
import type { Pcg32 } from "../rng.ts";
import { pickIndex } from "../sampling.ts";
import { FlowNode } from "./flow-node.ts";

/**
 * Zero-time, zero-capacity decision point. Probability, round-robin and
 * attribute rules decide once per entity (kept on the entity until it is
 * accepted). Shortest-queue picks the least-loaded target able to accept now
 * (load = entities inside; a queue adds the station it feeds; ties: listed order); if none can, the offering node waits on all
 * targets and the decision is retaken.
 */
export class RouterNode extends FlowNode {
  private readonly targets = new Map<number, FlowNode>();
  private nextRoundRobin = 0;
  private readonly rng: Pcg32;
  private readonly rule: EngineRouterRule;

  private readonly index: number;

  constructor(ctx: SimContext, index: number, spec: EngineNodeOfKind<"router">) {
    super(ctx, spec.id, "router", false);
    this.index = index;
    this.rng = ctx.stream(spec.id, "route");
    this.rule = spec.rule;
  }

  static targetIndices(rule: EngineRouterRule): readonly number[] {
    return rule.kind === "byAttribute"
      ? [...rule.cases.map((c) => c.target), rule.defaultTarget]
      : rule.targets;
  }

  connectTargets(resolve: (nodeIndex: number) => FlowNode): void {
    for (const i of RouterNode.targetIndices(this.rule)) this.targets.set(i, resolve(i));
  }

  canAccept(e: Entity): boolean {
    if (this.rule.kind === "shortestQueue") {
      for (const t of this.targets.values()) if (t.canAccept(e)) return true;
      return false;
    }
    return this.decided(e).canAccept(e);
  }

  /** A router holds nothing and keeps no line: its targets decide. */
  override admits(from: Dispatchable, e: Entity): boolean {
    if (this.rule.kind === "shortestQueue") return this.shortest(from, e) !== null;
    return this.decided(e).admits(from, e);
  }

  protected accept(): void {}

  override receive(from: Dispatchable, e: Entity): boolean {
    const target = this.rule.kind === "shortestQueue" ? this.shortest(from, e) : this.decided(e);
    if (target === null || !target.admits(from, e)) {
      this.refuse(from, e);
      return false;
    }
    this.entered++;
    this.exited++;
    this.ctx.record("leave", this.id, e);
    return target.receive(from, e);
  }

  /** The offer waits at the decided target, or at every target for shortest-queue. */
  override refuse(from: Dispatchable, e: Entity): void {
    if (this.rule.kind === "shortestQueue")
      for (const t of this.targets.values()) t.refuse(from, e);
    else this.decided(e).refuse(from, e);
  }

  private shortest(from: Dispatchable, e: Entity): FlowNode | null {
    let best: FlowNode | null = null;
    for (const t of this.targets.values()) {
      if (t.admits(from, e) && (best === null || t.load() < best.load())) best = t;
    }
    return best;
  }

  private decided(e: Entity): FlowNode {
    let choice = e.routes?.get(this.index);
    if (choice === undefined) {
      choice = this.decide(e);
      e.routes ??= new Map();
      e.routes.set(this.index, choice);
    }
    const target = this.targets.get(choice);
    if (target === undefined) throw new Error(`${this.id}: target ${choice} is not wired`);
    return target;
  }

  private decide(e: Entity): number {
    const r = this.rule;
    switch (r.kind) {
      case "probability":
        return r.targets[pickIndex(r.cumulative, this.rng.nextOpen01())] ?? -1;
      case "roundRobin":
        return r.targets[this.nextRoundRobin++ % r.targets.length] ?? -1;
      case "byAttribute": {
        const attr = r.attributeIndexByType[e.type];
        const value = attr === null || attr === undefined ? undefined : e.attrs[attr];
        return r.cases.find((c) => c.equals === value)?.target ?? r.defaultTarget;
      }
      case "shortestQueue":
        return -1;
    }
  }

  state(): ObjectState {
    return "idle";
  }

  contents(): void {}

  capacity(): number | null {
    return null;
  }
}
