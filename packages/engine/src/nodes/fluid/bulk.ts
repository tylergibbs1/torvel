import {
  type FluidView,
  type ObjectMetrics,
  type ObjectState,
  TorvelError,
} from "@torvel/contracts";
import type { EntityView, SimContext } from "../../context.ts";
import type { Entity } from "../../entity.ts";
import type { BulkPort, EngineFluidSpec, FluidMember, FluidNetwork } from "../../fluid/index.ts";
import { either, type Waits } from "../../waits-for.ts";
import { FlowNode } from "../flow-node.ts";
import { Membership } from "./carrier.ts";

type FillerSpec = Extract<EngineFluidSpec, { kind: "filler" }>;
type DischargerSpec = Extract<EngineFluidSpec, { kind: "discharger" }>;

type Holding =
  | { readonly kind: "idle" }
  | { readonly kind: "working"; readonly entity: Entity }
  | { readonly kind: "done"; readonly entity: Entity };

const IDLE: Holding = { kind: "idle" };

/**
 * A filler or discharger: it holds one entity, moves its amount in or out of the fluid
 * network, then offers it to the next object and takes the next entity once it has left.
 */
abstract class BulkStation extends FlowNode implements FluidMember, BulkPort {
  protected readonly member = new Membership();
  private holding: Holding = IDLE;

  constructor(ctx: SimContext, spec: FillerSpec | DischargerSpec) {
    super(ctx, spec.id, spec.kind, true);
  }

  joinNetwork(network: FluidNetwork, part: number): void {
    this.member.join(network, part);
    network.attach(part, this);
  }

  override start(): void {
    this.member.network.start();
  }

  /** Starts moving `e`'s amount; false when there is nothing to move. */
  protected abstract begin(e: Entity): boolean;
  /** What the entity is given when its amount has moved. */
  protected abstract finish(e: Entity): void;
  /** What this station is when the network moves nothing for it. */
  protected abstract stoppedState(): ObjectState;

  canAccept(): boolean {
    return this.holding.kind === "idle";
  }

  protected accept(e: Entity): void {
    this.markEnter(e);
    this.ctx.record("start", this.id, e);
    this.holding = { kind: "working", entity: e };
    // Nothing to move: it leaves in this instant's dispatch, not inside the offer that brought it.
    if (!this.begin(e)) {
      this.done(e);
      this.ctx.requestDispatch(this);
    }
  }

  fluidDone(): void {
    const h = this.holding;
    if (h.kind !== "working") return;
    this.done(h.entity);
    this.dispatch();
  }

  private done(e: Entity): void {
    this.finish(e);
    this.ctx.record("finish", this.id, e);
    this.holding = { kind: "done", entity: e };
    this.ctx.changed(this);
  }

  override dispatch(): void {
    const h = this.holding;
    if (h.kind !== "done" || !this.forward(h.entity)) return;
    this.holding = IDLE;
    this.ctx.changed(this);
    this.wakeUpstream();
  }

  protected remove(e: Entity): void {
    if (this.holding.kind !== "idle" && this.holding.entity === e) this.holding = IDLE;
  }

  state(): ObjectState {
    switch (this.holding.kind) {
      case "idle":
        return "idle";
      case "done":
        return "blocked";
      case "working":
        return this.member.network.flowing(this.member.part) ? "busy" : this.stoppedState();
    }
  }

  /**
   * Stuck holding a finished entity: room where it waits. Stuck while its entity's fluid has
   * stopped: the other stations on its network, which could start it again.
   */
  waitsFor(): Waits {
    const h = this.holding;
    if (h.kind === "idle") return null;
    if (h.kind === "done") return either(this.roomFor(h.entity));
    return either(this.member.network.stalledOn(this.member.part));
  }

  override blocksUpstream(): boolean {
    return this.holding.kind === "done";
  }

  contents(out: EntityView[]): void {
    const h = this.holding;
    if (h.kind === "working")
      out.push({ entity: h.entity, activity: "processing", progress: null });
    else if (h.kind === "done") out.push({ entity: h.entity, activity: "blocked", progress: 1 });
  }

  capacity(): number | null {
    return 1;
  }

  override fluidView(): FluidView {
    return this.member.network.view(this.member.part, this.ctx.now);
  }

  override resetStats(t: number): void {
    super.resetStats(t);
    this.member.network.resetStats(this.member.part, t);
  }

  override metrics(now: number, windowMs: number): ObjectMetrics {
    return {
      ...super.metrics(now, windowMs),
      fluid: this.member.network.metrics(this.member.part, now),
    };
  }
}

/** Fills each entity with a fixed amount drawn from its fluid inputs. */
export class FillerNode extends BulkStation {
  private readonly spec: FillerSpec;

  constructor(ctx: SimContext, spec: FillerSpec) {
    super(ctx, spec);
    this.spec = spec;
  }

  protected begin(): boolean {
    this.member.network.beginFill(this.member.part, this.spec.amount);
    return true;
  }

  protected finish(e: Entity): void {
    const amount = this.spec.amountAttribute;
    const a = amount?.indexByType[e.type];
    if (amount !== null && a !== null && a !== undefined) e.attrs[a] = amount.value;
    const p = this.spec.productAttribute?.[e.type];
    const product = this.member.network.productOf(this.member.part);
    if (p !== null && p !== undefined && product !== null) e.attrs[p] = product;
  }

  protected stoppedState(): ObjectState {
    return "starved";
  }
}

/** Empties each entity's amount into its fluid outputs. */
export class DischargerNode extends BulkStation {
  private readonly spec: DischargerSpec;

  constructor(ctx: SimContext, spec: DischargerSpec) {
    super(ctx, spec);
    this.spec = spec;
  }

  protected begin(e: Entity): boolean {
    const amount = this.amountOf(e);
    if (amount === 0) return false;
    this.member.network.beginDischarge(this.member.part, amount);
    return true;
  }

  private amountOf(e: Entity): number {
    const a = this.spec.amount;
    if (a.kind === "fixed") return a.base;
    const index = a.indexByType[e.type];
    const value = index === null || index === undefined ? undefined : e.attrs[index];
    if (typeof value !== "number" || !(value >= 0) || !Number.isFinite(value))
      throw new TorvelError(
        "expression_failed",
        `${this.id}.amount: entity ${e.id} has no amount to discharge (got ${value === undefined ? "a missing attribute" : String(value)}); give it a number of at least 0`,
      );
    return value * a.factor;
  }

  protected finish(): void {}

  protected stoppedState(): ObjectState {
    return "blocked";
  }
}
