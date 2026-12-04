import type { ObjectState } from "@torvel/contracts";
import type { EntityView, SimContext } from "../../context.ts";
import { Deque } from "../../deque.ts";
import type { EngineNodeOfKind } from "../../engine-model.ts";
import type { Entity } from "../../entity.ts";
import type { Pcg32 } from "../../rng.ts";
import { sampleTicks } from "../../sampling.ts";
import { either, type Waits } from "../../waits-for.ts";
import { FlowNode, finiteOrNull } from "../flow-node.ts";

type Spec = EngineNodeOfKind<"railTransport">;

/**
 * Carries each entity from the object feeding it to the object it feeds by train. Entities wait
 * here for a train standing on the load track, ride in its cars, and once set down at the unload
 * track wait (blocked) until the next object takes them. They stay inside the whole time.
 */
export class RailTransportNode extends FlowNode {
  private readonly waiting = new Deque<Entity>();
  private readonly riding = new Set<Entity>();
  /** Set down, and not yet taken by the next object; `then` resumes the train unloading it. */
  private readonly ready: { readonly entity: Entity; readonly then: () => void }[] = [];
  /** Entities taken out of the system while riding: the train skips them. */
  private readonly gone = new Set<Entity>();
  /** A train standing at the load track waiting for entities. */
  private watcher: (() => void) | null = null;
  private readonly rng: Pcg32;
  readonly spec: Spec;

  constructor(ctx: SimContext, spec: Spec) {
    super(ctx, spec.id, "railTransport", true);
    this.spec = spec;
    this.rng = ctx.stream(spec.id, "handling");
  }

  canAccept(): boolean {
    return this.occupancyNow < this.spec.capacity;
  }

  protected accept(e: Entity): void {
    this.markEnter(e);
    this.ctx.record("enter", this.id, e);
    this.waiting.pushBack(e);
    const w = this.watcher;
    this.watcher = null;
    w?.();
  }

  /** A train at the load track waits for the next entity; `then` runs once one arrives. */
  watch(then: () => void): void {
    this.watcher = then;
  }

  /** The longest-waiting entity, now on its way into a car; undefined when none waits. */
  take(): Entity | undefined {
    const e = this.waiting.popFront();
    if (e !== undefined) this.riding.add(e);
    return e;
  }

  loadTicks(): number {
    return this.spec.loadTime === null ? 0 : sampleTicks(this.spec.loadTime, this.rng);
  }

  unloadTicks(): number {
    return this.spec.unloadTime === null ? 0 : sampleTicks(this.spec.unloadTime, this.rng);
  }

  loaded(e: Entity): void {
    this.ctx.record("load", this.id, e);
  }

  /** Whether `e` left the system while riding (the train drops it). */
  lost(e: Entity): boolean {
    return this.gone.delete(e);
  }

  /** `e` is set down at the unload track; `then` runs once the next object has taken it. */
  unloaded(e: Entity, then: () => void): void {
    this.riding.delete(e);
    this.ctx.record("unload", this.id, e);
    // Called in the train's event: report the change the event's owner does not cover.
    this.ctx.changed(this);
    if (this.ready.length === 0 && this.forward(e)) {
      this.wakeUpstream();
      then();
      return;
    }
    this.ready.push({ entity: e, then });
  }

  override dispatch(): void {
    for (;;) {
      const r = this.ready[0];
      if (r === undefined || !this.forward(r.entity)) return;
      this.ready.shift();
      this.wakeUpstream();
      r.then();
    }
  }

  protected remove(e: Entity): void {
    if (this.waiting.remove(e)) return;
    const at = this.ready.findIndex((r) => r.entity === e);
    if (at >= 0) {
      const [r] = this.ready.splice(at, 1);
      r?.then();
      return;
    }
    this.riding.delete(e);
    this.gone.add(e);
  }

  /**
   * Set-down entities the next object refused wait for room there (their train waits with
   * them); waiting and riding ones move with the trains.
   */
  waitsFor(): Waits {
    const first = this.ready[0];
    return first === undefined ? null : either(this.roomFor(first.entity));
  }

  state(): ObjectState {
    if (this.ready.length > 0) return "blocked";
    return this.occupancyNow > 0 ? "busy" : "idle";
  }

  contents(out: EntityView[]): void {
    for (const entity of this.waiting) out.push({ entity, activity: "waiting", progress: null });
    for (const entity of this.riding) out.push({ entity, activity: "moving", progress: null });
    for (const r of this.ready) out.push({ entity: r.entity, activity: "blocked", progress: null });
  }

  capacity(): number | null {
    return finiteOrNull(this.spec.capacity);
  }
}
