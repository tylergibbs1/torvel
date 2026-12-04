import type { ObjectId, ObjectState } from "@torvel/contracts";
import { type EntityView, Phase, type SimContext, type SimEvent } from "../../context.ts";
import type { Entity } from "../../entity.ts";
import { either, type Waits } from "../../waits-for.ts";
import type { FlowNode } from "../flow-node.ts";
import { type EngineDivert, type EngineMerge, JunctionNode } from "./junction.ts";

export interface EngineTransfer {
  readonly id: ObjectId;
  readonly turntable: boolean;
  readonly passTime: number;
  readonly turnTime: number;
  /** Input and output pairs an item crosses without turning. */
  readonly straight: readonly { readonly from: ObjectId; readonly to: ObjectId }[];
  readonly merge: EngineMerge;
  readonly divert: EngineDivert;
}

type Holding =
  | { readonly kind: "idle" }
  | {
      readonly kind: "moving";
      readonly entity: Entity;
      readonly target: FlowNode;
      readonly turned: boolean;
      readonly start: number;
      readonly event: SimEvent;
    }
  | {
      readonly kind: "waiting";
      readonly entity: Entity;
      readonly target: FlowNode;
      readonly turned: boolean;
    }
  | { readonly kind: "returning"; readonly event: SimEvent };

const IDLE: Holding = { kind: "idle" };

/**
 * A transfer or turntable between belts: one item at a time, `passTime` straight across or
 * `turnTime` round a corner, then it waits for its output. A turntable turns back empty for
 * another `turnTime` after a turned item leaves.
 */
export class TransferNode extends JunctionNode {
  private readonly spec: EngineTransfer;
  private holding: Holding = IDLE;

  constructor(ctx: SimContext, spec: EngineTransfer) {
    super(ctx, spec.id, "transfer", spec.merge, spec.divert);
    this.spec = spec;
  }

  canAccept(): boolean {
    return this.holding.kind === "idle";
  }

  protected accept(e: Entity): void {
    const from = e.location?.id;
    this.markEnter(e);
    this.ctx.record("enter", this.id, e);
    const target = this.choose(e);
    const turned = !this.spec.straight.some((p) => p.from === from && p.to === target.id);
    const ticks = turned ? this.spec.turnTime : this.spec.passTime;
    const event = this.ctx.schedule(ticks, Phase.Departure, this, () => {
      this.ctx.record("finish", this.id, e);
      this.holding = { kind: "waiting", entity: e, target, turned };
      this.dispatch();
    });
    this.holding = { kind: "moving", entity: e, target, turned, start: this.ctx.now, event };
  }

  /** Holding a finished item its output refused: it waits for nothing else. */
  waitsFor(): Waits {
    return this.holding.kind === "waiting" ? either(this.roomFor(this.holding.entity)) : null;
  }

  override dispatch(): void {
    const h = this.holding;
    if (h.kind !== "waiting") return;
    if (!this.forward(h.entity, h.target)) return;
    if (this.spec.turntable && h.turned) {
      const event = this.ctx.schedule(this.spec.turnTime, Phase.Departure, this, () => this.free());
      this.holding = { kind: "returning", event };
      this.ctx.changed(this);
    } else this.free();
  }

  private free(): void {
    this.holding = IDLE;
    this.ctx.changed(this);
    this.wakeUpstream();
  }

  protected remove(e: Entity): void {
    const h = this.holding;
    if ((h.kind === "moving" || h.kind === "waiting") && h.entity === e) {
      if (h.kind === "moving") h.event.cancelled = true;
      this.free();
    }
  }

  state(): ObjectState {
    switch (this.holding.kind) {
      case "idle":
        return "idle";
      case "waiting":
        return "blocked";
      default:
        return "busy";
    }
  }

  override blocksUpstream(): boolean {
    return this.holding.kind === "waiting";
  }

  contents(out: EntityView[]): void {
    const h = this.holding;
    if (h.kind === "moving") {
      const span = h.event.time - h.start;
      out.push({
        entity: h.entity,
        activity: "moving",
        progress: span > 0 ? (this.ctx.now - h.start) / span : 1,
      });
    } else if (h.kind === "waiting")
      out.push({ entity: h.entity, activity: "blocked", progress: 1 });
  }

  capacity(): number | null {
    return 1;
  }
}
