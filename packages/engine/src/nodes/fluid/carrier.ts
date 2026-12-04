import type { FluidView, ObjectMetrics, ObjectState } from "@torvel/contracts";
import type { EntityView, SimContext } from "../../context.ts";
import type { Entity } from "../../entity.ts";
import type { EngineFluidSpec, FluidMember, FluidNetwork } from "../../fluid/index.ts";
import type { Waits } from "../../waits-for.ts";
import { FlowNode, holdsNothing } from "../flow-node.ts";

/** The network a fluid node belongs to; set once when the simulation wires it. */
export class Membership {
  private joined: { readonly network: FluidNetwork; readonly part: number } | null = null;

  join(network: FluidNetwork, part: number): void {
    this.joined = { network, part };
  }

  get network(): FluidNetwork {
    if (this.joined === null) throw new Error("fluid node was never wired into its network");
    return this.joined.network;
  }

  get part(): number {
    if (this.joined === null) throw new Error("fluid node was never wired into its network");
    return this.joined.part;
  }
}

/**
 * A tank, pipe, valve, supply, drain or blender: it carries only fluid, so no entity ever
 * enters it. Its state, metrics and view come from the network.
 */
export class FluidCarrierNode extends FlowNode implements FluidMember {
  private readonly member = new Membership();

  constructor(ctx: SimContext, spec: EngineFluidSpec) {
    super(ctx, spec.id, spec.kind, false);
  }

  joinNetwork(network: FluidNetwork, part: number): void {
    this.member.join(network, part);
  }

  override start(): void {
    this.member.network.start();
  }

  canAccept(): boolean {
    return false;
  }

  /** No entity is ever offered to it, so nothing waits on it here. */
  waitsFor(): Waits {
    return null;
  }

  protected accept(e: Entity): void {
    holdsNothing(this, e);
  }

  protected remove(e: Entity): void {
    holdsNothing(this, e);
  }

  state(): ObjectState {
    return this.member.network.state(this.member.part);
  }

  contents(_out: EntityView[]): void {}

  capacity(): number | null {
    return null;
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
