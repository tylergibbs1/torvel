import type { ObjectState } from "@torvel/contracts";
import type { Dispatchable } from "../context.ts";
import type { Entity } from "../entity.ts";
import type { Waits } from "../waits-for.ts";
import { FlowNode, holdsNothing } from "./flow-node.ts";

/**
 * Zero-time, zero-capacity object that acts on an entity as it passes: it
 * passes only when the next object takes it, and keeps no line of its own
 * (an offer it refuses waits at the next object). `reached` runs when an
 * entity is first offered on a visit, `passed` once it has gone on.
 */
export abstract class PassThroughNode extends FlowNode {
  /**
   * Where each entity was (object and entry tick) when it was first offered
   * on its current visit; a later visit comes from somewhere else.
   */
  private readonly arrived = new WeakMap<Entity, { at: Entity["location"]; since: number }>();

  /** First offer of `e` on this visit, before the next object is asked. */
  protected reached(_e: Entity): void {}

  /** `e` went on to the next object now. */
  protected abstract passed(e: Entity): void;

  private get next(): FlowNode {
    const next = this.downstream;
    if (next === null) throw new Error(`${this.id} has no downstream connection`);
    return next;
  }

  private arrive(e: Entity): void {
    const seen = this.arrived.get(e);
    if (seen !== undefined && seen.at === e.location && seen.since === e.enteredAt) return;
    this.arrived.set(e, { at: e.location, since: e.enteredAt });
    this.reached(e);
  }

  canAccept(e: Entity): boolean {
    return this.next.canAccept(e);
  }

  override admits(from: Dispatchable, e: Entity): boolean {
    this.arrive(e);
    return this.next.admits(from, e);
  }

  protected accept(): void {}

  override receive(from: Dispatchable, e: Entity): boolean {
    this.arrive(e);
    const next = this.next;
    if (!next.admits(from, e)) {
      next.refuse(from, e);
      return false;
    }
    this.arrived.delete(e);
    this.entered++;
    this.exited++;
    this.passed(e);
    return next.receive(from, e);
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
