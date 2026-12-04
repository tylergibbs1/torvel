import type { ObjectState } from "@torvel/contracts";
import { type Dispatchable, Phase, type SimContext } from "../../context.ts";
import type { EngineNodeOfKind } from "../../engine-model.ts";
import type { Entity } from "../../entity.ts";
import type { Waits } from "../../waits-for.ts";
import { FlowNode, holdsNothing } from "../flow-node.ts";
import type { ShiftListener } from "../schedule.ts";

/**
 * Zero-time, zero-capacity barrier. While closed it refuses every offer, which
 * waits in its line, and opening wakes that line. While open an entity passes
 * when the next object takes it. A schedule gate is open on shift; a takt gate
 * gets `count` passes at time 0 and at every multiple of `interval`, unused
 * passes lapsing.
 */
export class GateNode extends FlowNode implements ShiftListener {
  /** Entities that may still pass now: unlimited while a schedule gate is open, 0 while closed. */
  private passes: number;

  private readonly spec: EngineNodeOfKind<"gate">;

  constructor(ctx: SimContext, spec: EngineNodeOfKind<"gate">) {
    super(ctx, spec.id, "gate", false);
    this.spec = spec;
    this.passes = spec.control.kind === "takt" ? spec.control.count : Number.POSITIVE_INFINITY;
  }

  override start(): void {
    const c = this.spec.control;
    if (c.kind !== "takt") return;
    const next = () =>
      this.ctx.schedule(c.interval, Phase.Failure, this, () => {
        this.setPasses(c.count);
        next();
      });
    next();
  }

  setShift(on: boolean): void {
    this.setPasses(on ? Number.POSITIVE_INFINITY : 0);
  }

  private setPasses(passes: number): void {
    const wasOpen = this.passes > 0;
    this.passes = passes;
    if (passes > 0 !== wasOpen) this.recordTurn();
    if (passes > 0) this.wakeUpstream();
  }

  private recordTurn(): void {
    this.ctx.record(this.passes > 0 ? "gateOpen" : "gateClose", this.id, null);
    this.ctx.changed(this);
  }

  private get next(): FlowNode {
    const next = this.downstream;
    if (next === null) throw new Error(`${this.id} has no downstream connection`);
    return next;
  }

  canAccept(e: Entity): boolean {
    return this.passes > 0 && this.next.canAccept(e);
  }

  override admits(from: Dispatchable, e: Entity): boolean {
    return this.passes > 0 && this.inTurn(from, e) && this.next.admits(from, e);
  }

  protected accept(): void {}

  override receive(from: Dispatchable, e: Entity): boolean {
    if (!this.admits(from, e)) {
      this.refuse(from, e);
      return false;
    }
    this.entered++;
    this.exited++;
    this.passes--;
    if (this.passes === 0) this.recordTurn();
    return this.next.receive(from, e);
  }

  /** Waits here while closed (or behind others waiting here); otherwise at the next object. */
  override refuse(from: Dispatchable, e: Entity): void {
    if (this.passes > 0 && this.inTurn(from, e)) this.next.refuse(from, e);
    else super.refuse(from, e);
  }

  /** A closed gate is not blocking: the work in front of it is simply held. */
  override blocksUpstream(): boolean {
    return this.passes > 0 && this.next.blocksUpstream();
  }

  protected remove(e: Entity): never {
    holdsNothing(this, e);
  }

  state(): ObjectState {
    return this.passes > 0 ? "idle" : "offShift";
  }

  contents(): void {}

  capacity(): number | null {
    return null;
  }

  /** Closed, it opens again on its own (takt or schedule); open, offers wait at the next object. */
  waitsFor(): Waits {
    return this.passes > 0 ? [{ kind: "room", on: this.next }] : null;
  }
}
