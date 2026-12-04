import { type ObjectId, type ObjectKind, TorvelError } from "@torvel/contracts";
import type { Dispatchable, SimContext } from "../../context.ts";
import type { Entity } from "../../entity.ts";
import { type FieldExpr, holds } from "../../expr/index.ts";
import type { Pcg32 } from "../../rng.ts";
import { FlowNode } from "../flow-node.ts";

/**
 * Who enters first when several inputs wait (docs/simulation-semantics.md, "Conveyors").
 * `inputs` are the objects feeding this one: in connection order for `firstCome`, in rank
 * order for `priority`.
 */
export interface EngineMerge {
  readonly rule: "firstCome" | "priority";
  readonly inputs: readonly ObjectId[];
}

/** Which output an item takes; `single` when there is one. Targets are node indices. */
export type EngineDivert =
  | { readonly kind: "single"; readonly target: number }
  | { readonly kind: "roundRobin"; readonly targets: readonly number[] }
  | {
      readonly kind: "condition";
      readonly cases: readonly { readonly when: FieldExpr; readonly target: number }[];
      readonly defaultTarget: number;
    }
  | {
      readonly kind: "destination";
      /** The text attribute's index for each entity type; null where the type lacks it. */
      readonly attributeIndexByType: readonly (number | null)[];
      /** For each object an output leads to, the first output (in `to` order) reaching it. */
      readonly routes: readonly { readonly destination: string; readonly target: number }[];
      readonly defaultTarget: number;
    };

function divertTargets(d: EngineDivert): readonly number[] {
  switch (d.kind) {
    case "single":
      return [d.target];
    case "roundRobin":
      return d.targets;
    case "condition":
      return [...d.cases.map((c) => c.target), d.defaultTarget];
    case "destination":
      return [...d.routes.map((r) => r.target), d.defaultTarget];
  }
}

/**
 * A conveyor object's inputs and outputs: one wait line per input, merged by the merge rule,
 * and the divert that picks each item's output. Belts and transfers extend it.
 */
export abstract class JunctionNode extends FlowNode {
  private readonly merge: EngineMerge;
  private readonly divert: EngineDivert;
  private readonly outputs = new Map<number, FlowNode>();
  private readonly routes: ReadonlyMap<string, number>;
  private nextRoundRobin = 0;
  private readonly divertRng: Pcg32;

  constructor(
    ctx: SimContext,
    id: ObjectId,
    kind: ObjectKind,
    merge: EngineMerge,
    divert: EngineDivert,
  ) {
    // One line per input, plus one for offers from anywhere else (behind a router).
    super(ctx, id, kind, true, merge.inputs.length + 1);
    this.merge = merge;
    this.divert = divert;
    this.divertRng = ctx.stream(id, "divert");
    this.routes = new Map(
      divert.kind === "destination" ? divert.routes.map((r) => [r.destination, r.target]) : [],
    );
  }

  override connectTargets(resolve: (nodeIndex: number) => FlowNode): void {
    for (const i of divertTargets(this.divert)) this.outputs.set(i, resolve(i));
  }

  protected override lineOf(e: Entity): number {
    const at = e.location === null ? -1 : this.merge.inputs.indexOf(e.location.id as ObjectId);
    return at < 0 ? this.merge.inputs.length : at;
  }

  /**
   * Besides its own line's order, an offer must win the merge: `priority` lets no input in
   * while an earlier-ranked one waits; `firstCome` lets in the longest wait, ties to the
   * earlier input.
   */
  protected override inTurn(from: Dispatchable, e: Entity): boolean {
    if (!super.inTurn(from, e)) return false;
    const mine = this.lineOf(e);
    const since = e.blockedSince ?? this.ctx.now;
    for (let line = 0; line <= this.merge.inputs.length; line++) {
      if (line === mine) continue;
      const other = this.lineHeadSince(line);
      if (other === null) continue;
      const ahead =
        this.merge.rule === "priority"
          ? line < mine
          : other < since || (other === since && line < mine);
      if (ahead) return false;
    }
    return true;
  }

  /**
   * The output this object waits on when it cannot take an item and nothing inside it will
   * change until that output takes its front item; null while anything here can still move.
   */
  abstract stuckOn(): FlowNode | null;

  /**
   * Throws a gridlock when this object is stuck on a chain of stuck conveyor objects that leads
   * back to it: every one is full and waits on the next, so no item can ever move again.
   */
  protected checkGridlock(): void {
    const loop: JunctionNode[] = [this];
    for (let at: JunctionNode = this; ; ) {
      const next = at.stuckOn();
      if (!(next instanceof JunctionNode)) return;
      if (next === this) throw gridlock(loop);
      if (loop.includes(next)) return;
      loop.push(next);
      at = next;
    }
  }

  /** The output `e` takes, decided now; callers keep the answer for the item. */
  protected choose(e: Entity): FlowNode {
    const target = this.decide(e);
    const node = this.outputs.get(target);
    if (node === undefined) throw new Error(`${this.id}: output ${target} is not wired`);
    return node;
  }

  private decide(e: Entity): number {
    const d = this.divert;
    switch (d.kind) {
      case "single":
        return d.target;
      case "roundRobin":
        return d.targets[this.nextRoundRobin++ % d.targets.length] ?? -1;
      case "condition": {
        const env = { entity: e, now: this.ctx.now, rng: this.divertRng };
        return d.cases.find((c) => holds(c.when, env))?.target ?? d.defaultTarget;
      }
      case "destination": {
        const attr = d.attributeIndexByType[e.type];
        const value = attr === null || attr === undefined ? undefined : e.attrs[attr];
        return (typeof value === "string" ? this.routes.get(value) : undefined) ?? d.defaultTarget;
      }
    }
  }
}

function gridlock(loop: readonly JunctionNode[]): TorvelError {
  const waits = loop.map((n, i) => `"${n.id}" waits for "${loop[(i + 1) % loop.length]?.id}"`);
  return new TorvelError(
    "gridlock",
    `Conveyors are gridlocked: ${waits.join(", ")}, and each is full, so no item can move again. ` +
      "Give the loop an exit or more room, or let fewer items in.",
  );
}
