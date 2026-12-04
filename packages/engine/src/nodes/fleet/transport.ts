import { type EntityActivity, type ObjectState, TorvelError } from "@torvel/contracts";
import type { EntityView, SimContext } from "../../context.ts";
import { Deque } from "../../deque.ts";
import type { EngineNodeOfKind } from "../../engine-model.ts";
import type { Entity } from "../../entity.ts";
import type { Pcg32 } from "../../rng.ts";
import { sampleTicks } from "../../sampling.ts";
import { either, type Waits } from "../../waits-for.ts";
import { FlowNode, finiteOrNull } from "../flow-node.ts";
import { FleetNode, type Hauler } from "./fleet.ts";

type Spec = EngineNodeOfKind<"fleetTransport">;

/**
 * Carries each entity from the object feeding it to the object it feeds on a vehicle of its
 * fleet. Entities stay inside from their request until the next object takes them: waiting for
 * a vehicle, riding, then blocked on the vehicle while the next object is full.
 */
export class FleetTransportNode extends FlowNode implements Hauler {
  private fleetNode: FleetNode | null = null;
  private readonly riding = new Map<Entity, EntityActivity>();
  /** Unloaded entities the next object has not taken yet, in unloading order. */
  private readonly ready = new Deque<Entity>();
  /** Entities taken out of the system while a vehicle was sent for them or carried them. */
  private readonly gone = new Set<Entity>();
  private readonly rng: Pcg32;

  private readonly spec: Spec;

  constructor(ctx: SimContext, spec: Spec) {
    super(ctx, spec.id, "fleetTransport", true);
    this.spec = spec;
    this.rng = ctx.stream(spec.id, "handling");
  }

  get pickup(): number {
    return this.spec.pickup;
  }

  get dropoff(): number {
    return this.spec.dropoff;
  }

  connectFleet(node: FlowNode): void {
    if (!(node instanceof FleetNode))
      throw new TorvelError("internal", `${this.id}: ${node.id} is not a fleet`);
    this.fleetNode = node;
  }

  private get fleet(): FleetNode {
    if (this.fleetNode === null) throw new TorvelError("internal", `${this.id} has no fleet`);
    return this.fleetNode;
  }

  canAccept(): boolean {
    return this.occupancyNow < this.spec.capacity;
  }

  protected accept(e: Entity): void {
    this.markEnter(e);
    this.ctx.record("enter", this.id, e);
    this.riding.set(e, "waiting");
    this.fleet.request(this, e);
  }

  loadTicks(): number {
    return this.spec.loadTime === null ? 0 : sampleTicks(this.spec.loadTime, this.rng);
  }

  unloadTicks(): number {
    return this.spec.unloadTime === null ? 0 : sampleTicks(this.spec.unloadTime, this.rng);
  }

  loaded(e: Entity): void {
    if (this.gone.has(e)) return;
    this.riding.set(e, "moving");
    this.ctx.record("load", this.id, e);
  }

  unloaded(e: Entity): boolean {
    if (this.gone.delete(e)) return true;
    this.ctx.record("unload", this.id, e);
    this.riding.delete(e);
    if (this.ready.length === 0 && this.forward(e)) {
      this.wakeUpstream();
      return true;
    }
    this.ready.pushBack(e);
    return false;
  }

  override dispatch(): void {
    for (;;) {
      const e = this.ready.peekFront();
      if (e === undefined || !this.forward(e)) return;
      this.ready.popFront();
      this.wakeUpstream();
      this.fleet.delivered(e);
    }
  }

  /**
   * `e` leaves the system from in here (preemption that terminates): a request not yet served is
   * withdrawn, a vehicle blocked with it is free, and one on its way finishes its trip empty.
   */
  protected remove(e: Entity): void {
    this.riding.delete(e);
    if (this.ready.remove(e)) this.fleet.delivered(e);
    else if (!this.fleet.withdraw(e)) this.gone.add(e);
  }

  /** Room frees when a vehicle unloads and the next object takes its entity: it waits for them. */
  waitsFor(): Waits {
    if (this.gone.size > 0) return null;
    return either(this.fleet.carrying(this, [...this.riding.keys(), ...this.ready]));
  }

  state(): ObjectState {
    if (this.ready.length > 0) return "blocked";
    return this.occupancyNow > 0 ? "busy" : "idle";
  }

  contents(out: EntityView[]): void {
    for (const [entity, activity] of this.riding) out.push({ entity, activity, progress: null });
    for (const entity of this.ready) out.push({ entity, activity: "blocked", progress: null });
  }

  capacity(): number | null {
    return finiteOrNull(this.spec.capacity);
  }
}
