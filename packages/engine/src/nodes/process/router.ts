import type { ObjectState } from "@torvel/contracts";
import type { Dispatchable, SimContext } from "../../context.ts";
import type { Decider, DecisionRequest } from "../../decisions.ts";
import type { EngineNodeOfKind, EngineRouterRule } from "../../engine-model.ts";
import type { Entity } from "../../entity.ts";
import type { Pcg32 } from "../../rng.ts";
import { pickIndex } from "../../sampling.ts";
import { FlowNode, holdsNothing } from "../flow-node.ts";

type ConditionCase = Extract<EngineRouterRule, { kind: "condition" }>["cases"][number];

/** Whether `e` satisfies the case; never when its type lacks the attribute. */
function holds(c: ConditionCase, e: Entity): boolean {
  const at = c.attributeIndexByType[e.type];
  const v = at === null || at === undefined ? undefined : e.attrs[at];
  if (v === undefined) return false;
  switch (c.op) {
    case "=":
      return v === c.value;
    case "!=":
      return v !== c.value;
    case "<":
      return v < c.value;
    case "<=":
      return v <= c.value;
    case ">":
      return v > c.value;
    case ">=":
      return v >= c.value;
  }
}

/**
 * Zero-time, zero-capacity decision point. Probability, round-robin and
 * attribute rules decide once per entity (kept on the entity until it is
 * accepted). Shortest-queue picks the least-loaded target able to accept now
 * (load = entities inside; a queue adds the station it feeds; ties: listed order); if none can, the offering node waits on all
 * targets and the decision is retaken. An external rule asks the simulation's
 * decision queue and holds the offer until the choice comes back (round-robin
 * when the simulation has no queue).
 */
export class RouterNode extends FlowNode implements Decider {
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
    return rule.kind === "byAttribute" || rule.kind === "condition"
      ? [...new Set([...rule.cases.map((c) => c.target), rule.defaultTarget])]
      : rule.targets;
  }

  connectTargets(resolve: (nodeIndex: number) => FlowNode): void {
    for (const i of RouterNode.targetIndices(this.rule)) this.targets.set(i, resolve(i));
  }

  get options(): readonly FlowNode[] {
    return RouterNode.targetIndices(this.rule).map((i) => this.targets.get(i) as FlowNode);
  }

  choose(request: DecisionRequest, option: number): void {
    const target = RouterNode.targetIndices(this.rule)[option];
    if (target === undefined) throw new Error(`${this.id}: no option ${option}`);
    request.entity.routes ??= new Map();
    request.entity.routes.set(this.index, target);
    this.ctx.requestDispatch(request.from);
  }

  canAccept(e: Entity): boolean {
    if (this.rule.kind === "shortestQueue") {
      for (const t of this.targets.values()) if (t.canAccept(e)) return true;
      return false;
    }
    return this.decided(e)?.canAccept(e) ?? false;
  }

  /** A router holds nothing and keeps no line: its targets decide. */
  override admits(from: Dispatchable, e: Entity): boolean {
    if (this.rule.kind === "shortestQueue") return this.shortest(from, e) !== null;
    return this.decided(e, from)?.admits(from, e) ?? false;
  }

  protected accept(): void {}

  override receive(from: Dispatchable, e: Entity): boolean {
    const target =
      this.rule.kind === "shortestQueue" ? this.shortest(from, e) : this.decided(e, from);
    if (target === null || !target.admits(from, e)) {
      this.refuse(from, e);
      return false;
    }
    this.entered++;
    this.exited++;
    this.ctx.record("leave", this.id, e);
    return target.receive(from, e);
  }

  /**
   * The offer waits at the decided target, or at every target for shortest-queue.
   * An offer waiting for an outside decision is woken when the choice is made.
   */
  override refuse(from: Dispatchable, e: Entity): void {
    if (this.rule.kind === "shortestQueue")
      for (const t of this.targets.values()) t.refuse(from, e);
    else this.decided(e, from)?.refuse(from, e);
  }

  private shortest(from: Dispatchable, e: Entity): FlowNode | null {
    let best: FlowNode | null = null;
    for (const t of this.targets.values()) {
      if (t.admits(from, e) && (best === null || t.load() < best.load())) best = t;
    }
    return best;
  }

  /** The target chosen for `e`; null while an outside decision is pending (asked for when `from` is known). */
  private decided(e: Entity, from?: Dispatchable): FlowNode | null {
    let choice = e.routes?.get(this.index);
    if (choice === undefined) {
      const queue = this.ctx.decisions;
      if (this.rule.kind === "external" && queue !== null) {
        if (from !== undefined) queue.ask({ router: this, from, entity: e });
        return null;
      }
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
      case "external":
        return r.targets[this.nextRoundRobin++ % r.targets.length] ?? -1;
      case "byAttribute": {
        const attr = r.attributeIndexByType[e.type];
        const value = attr === null || attr === undefined ? undefined : e.attrs[attr];
        return r.cases.find((c) => c.equals === value)?.target ?? r.defaultTarget;
      }
      case "condition":
        return r.cases.find((c) => holds(c, e))?.target ?? r.defaultTarget;
      case "shortestQueue":
        return -1;
    }
  }

  state(): ObjectState {
    return "idle";
  }

  contents(): void {}

  protected remove(e: Entity): never {
    holdsNothing(this, e);
  }

  capacity(): number | null {
    return null;
  }
}
