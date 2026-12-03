import type { ObjectId, ObjectKind, ObjectMetrics, ObjectState } from "@unbuilt/contracts";
import type { Dispatchable, EntityView, SimContext } from "../context.ts";
import type { Entity } from "../entity.ts";
import { SampleAccumulator, TimeWeighted } from "../stats.ts";

export const MS_TO_S = 1 / 1000;

/**
 * Base for every object entities pass through. Flow is push-based: a node
 * offers an entity with `downstream.receive(this, e)`. A refusal registers the
 * offering node as a waiter; when capacity frees up the waiters get a dispatch
 * event (phase 3) and offer again, in the order they were refused.
 */
export abstract class FlowNode implements Dispatchable {
  dispatchPending = false;
  private waiters: Dispatchable[] = [];
  private nextNode: FlowNode | null = null;
  protected entered = 0;
  protected exited = 0;
  protected readonly occupancy = new TimeWeighted(0);
  protected readonly timeIn: SampleAccumulator | null;

  protected readonly ctx: SimContext;
  readonly id: ObjectId;
  readonly kind: ObjectKind;

  constructor(ctx: SimContext, id: ObjectId, kind: ObjectKind, tracksTimeIn: boolean) {
    this.ctx = ctx;
    this.id = id;
    this.kind = kind;
    this.timeIn = tracksTimeIn ? new SampleAccumulator() : null;
  }

  /** Wire the single downstream node (not used by sinks and routers). */
  connect(next: FlowNode): void {
    this.nextNode = next;
  }

  /** Whether `e` could enter right now. Pure, except that routers fix their decision. */
  abstract canAccept(e: Entity): boolean;
  protected abstract accept(e: Entity): void;
  abstract state(): ObjectState;
  abstract contents(out: EntityView[]): void;
  abstract capacity(): number | null;

  receive(from: Dispatchable, e: Entity): boolean {
    if (this.canAccept(e)) {
      this.accept(e);
      return true;
    }
    this.addWaiter(from);
    this.refused(e);
    return false;
  }

  /**
   * True when this node refuses work because it is full of entities that cannot
   * move on (blocking that propagates upstream). A station that is busy, down or
   * off shift is not blocking: the work in front of it is simply waiting.
   */
  blocksUpstream(): boolean {
    return this.state() === "blocked";
  }

  /** Hook for nodes that track why they refused (processors waiting for resources). */
  protected refused(_e: Entity): void {}

  addWaiter(node: Dispatchable): void {
    if (!this.waiters.includes(node)) this.waiters.push(node);
  }

  protected wakeUpstream(): void {
    if (this.waiters.length === 0) return;
    const waiters = this.waiters;
    this.waiters = [];
    for (const w of waiters) this.ctx.requestDispatch(w);
  }

  /** Schedule initial events. */
  start(): void {}

  /** Retry pushing waiting entities downstream. */
  dispatch(): void {}

  /**
   * Offer `e` downstream. On success the leave is recorded here (exit count,
   * occupancy, time in object), measured before the receiver restamps the entity.
   */
  protected forward(e: Entity): boolean {
    if (this.nextNode === null) throw new Error(`${this.id} has no downstream connection`);
    const enteredAt = e.enteredAt;
    if (!this.nextNode.receive(this, e)) return false;
    this.exited++;
    this.occupancy.add(this.ctx.now, -1);
    this.timeIn?.add(this.ctx.now - enteredAt);
    return true;
  }

  protected markEnter(e: Entity): void {
    e.enteredAt = this.ctx.now;
    e.routes = null;
    this.entered++;
    this.occupancy.add(this.ctx.now, 1);
  }

  get occupancyNow(): number {
    return this.occupancy.current;
  }

  /** Work queued at this object, as seen by shortest-queue routing. */
  load(): number {
    return this.occupancy.current;
  }

  protected get downstream(): FlowNode | null {
    return this.nextNode;
  }

  resetStats(t: number): void {
    this.entered = 0;
    this.exited = 0;
    this.occupancy.reset(t);
    this.timeIn?.reset();
  }

  metrics(now: number, _windowMs: number): ObjectMetrics {
    return {
      kind: this.kind,
      entered: this.entered,
      exited: this.exited,
      occupancy: this.occupancy.stat(now),
      timeInObject: this.timeIn?.stat(MS_TO_S) ?? null,
      states: null,
      utilization: null,
    };
  }
}

export function finiteOrNull(capacity: number): number | null {
  return Number.isFinite(capacity) ? capacity : null;
}
