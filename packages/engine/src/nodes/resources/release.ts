import type { ObjectState } from "@torvel/contracts";
import type { Dispatchable, SimContext } from "../../context.ts";
import type { EngineNodeOfKind } from "../../engine-model.ts";
import type { Entity } from "../../entity.ts";
import type { Waits } from "../../waits-for.ts";
import { FlowNode, holdsNothing } from "../flow-node.ts";
import type { Holding } from "../holdings.ts";
import type { PoolRuntime } from "../pool.ts";

/**
 * Zero-time pass-through that gives back units an entity took at Seize
 * objects (all of them, or those of some pools). An entity passes only when
 * the next object takes it; the units it gives back are handed out after it
 * has entered that object, in request order.
 */
export class ReleaseNode extends FlowNode {
  private readonly which: (h: Holding) => boolean;

  constructor(ctx: SimContext, spec: EngineNodeOfKind<"release">, pools: readonly PoolRuntime[]) {
    super(ctx, spec.id, "release", false);
    const only = spec.pools === null ? null : new Set(spec.pools.map((i) => pools[i]));
    this.which = only === null ? () => true : (h) => only.has(h.pool);
  }

  private get next(): FlowNode {
    const next = this.downstream;
    if (next === null) throw new Error(`${this.id} has no downstream connection`);
    return next;
  }

  canAccept(e: Entity): boolean {
    return this.next.canAccept(e);
  }

  override admits(from: Dispatchable, e: Entity): boolean {
    return this.next.admits(from, e);
  }

  protected accept(): void {}

  override receive(from: Dispatchable, e: Entity): boolean {
    const next = this.next;
    if (!next.admits(from, e)) {
      next.refuse(from, e);
      return false;
    }
    const ctx = this.ctx;
    const released = ctx.holdings.giveBack(e, this.which);
    this.entered++;
    this.exited++;
    if (released) ctx.record("release", this.id, e);
    const taken = next.receive(from, e);
    if (released) ctx.holdings.regrant();
    return taken;
  }

  override blocksUpstream(): boolean {
    return this.next.blocksUpstream();
  }

  override refuse(from: Dispatchable, e: Entity): void {
    this.next.refuse(from, e);
  }

  protected remove(e: Entity): never {
    holdsNothing(this, e);
  }

  state(): ObjectState {
    return "idle";
  }

  contents(): void {}

  capacity(): number | null {
    return null;
  }

  /** Offers wait at the next object, never here. */
  waitsFor(): Waits {
    return null;
  }
}
