import {
  type ObjectId,
  type ObjectKind,
  type ObjectMetrics,
  type ObjectState,
  type Sketch,
  TorvelError,
} from "@torvel/contracts";
import {
  type Dispatchable,
  type EntityView,
  NOT_RECORDED,
  type Observed,
  type SimContext,
} from "../context.ts";
import type { Entity } from "../entity.ts";
import { SampleAccumulator, TimeWeighted } from "../stats.ts";
import { WaitList } from "../wait-list.ts";
import type { Resident } from "./resident.ts";

export const MS_TO_S = 1 / 1000;

/**
 * Base for every object entities pass through. Flow is push-based: a node
 * offers an entity with `downstream.receive(this, e)`. A refusal puts the
 * offer in the node's `WaitList`; refused offers get in by block time (FIFO),
 * before any newcomer, and freed capacity wakes the first in line with a
 * dispatch event (phase 3).
 */
export abstract class FlowNode implements Dispatchable, Observed, Resident {
  dispatchPending = false;
  historySlot = NOT_RECORDED;
  private readonly waitList: WaitList;
  private nextNode: FlowNode | null = null;
  protected entered = 0;
  protected exited = 0;
  /** Entities this object removed because it was full (queues set to drop). */
  protected dropped = 0;
  /** Private so every change goes through `adjustOccupancy`, which history sees. */
  private readonly occupancy = new TimeWeighted(0);
  protected readonly timeIn: SampleAccumulator | null;

  protected readonly ctx: SimContext;
  readonly id: ObjectId;
  readonly kind: ObjectKind;

  constructor(ctx: SimContext, id: ObjectId, kind: ObjectKind, tracksTimeIn: boolean) {
    this.ctx = ctx;
    this.id = id;
    this.kind = kind;
    this.timeIn = tracksTimeIn ? new SampleAccumulator() : null;
    this.waitList = new WaitList(ctx);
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
  /**
   * Takes `e` out of this object's own structures (cancelling its timed
   * activity), for `evict`. Objects nothing can rest in never hold a
   * preempted entity.
   */
  protected abstract remove(e: Entity): void;

  /** No timed activity to stop by default: a frozen entity simply cannot leave. */
  freeze(_e: Entity): void {}

  /** By default a thawed entity may leave again. */
  thaw(_e: Entity): void {
    this.ctx.requestDispatch(this);
  }

  evict(e: Entity): void {
    this.remove(e);
    this.adjustOccupancy(-1);
    this.ctx.system.scrapped++;
    this.ctx.retire(e);
    this.ctx.record("scrap", this.id, e);
    this.wakeUpstream();
    this.ctx.requestDispatch(this);
  }

  /** Whether `from`'s offer of `e` would be taken now: there is room and it is `from`'s turn. */
  admits(from: Dispatchable, e: Entity): boolean {
    return this.canAccept(e) && this.waitList.isTurn(from);
  }

  receive(from: Dispatchable, e: Entity): boolean {
    if (this.admits(from, e)) {
      WaitList.admitted(e);
      this.accept(e);
      return true;
    }
    this.refuse(from, e);
    return false;
  }

  /**
   * Turn `e` away: the offer waits in line and `from` is woken when it is
   * first and this node may have room; a node short of room notes the refusal
   * (a processor queues for resources). The only way to register a waiter,
   * so no caller can skip the bookkeeping.
   */
  refuse(from: Dispatchable, e: Entity): void {
    this.waitList.add(from, e);
    if (!this.canAccept(e)) this.refused(e);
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

  /** Room may have freed up: the first offer in line tries again. */
  protected wakeUpstream(): void {
    this.waitList.wake();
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
    // An entity waiting to get preempted units back stays where it is.
    if (e.reseizing !== null) return false;
    const enteredAt = e.enteredAt;
    if (!this.nextNode.receive(this, e)) return false;
    this.exited++;
    this.adjustOccupancy(-1);
    this.timeIn?.add(this.ctx.now - enteredAt);
    return true;
  }

  protected markEnter(e: Entity): void {
    this.ctx.entered(this.id, e);
    e.location = this;
    e.enteredAt = this.ctx.now;
    e.routes = null;
    this.entered++;
    this.adjustOccupancy(1);
  }

  /** Changes the entity count inside this object by `delta`, now. */
  protected adjustOccupancy(delta: number): void {
    this.occupancy.add(this.ctx.now, delta);
    this.ctx.changed(this);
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

  /** Keep a quantile sketch of time in object (seconds), when this object measures it. */
  trackTallies(scale: number): void {
    this.timeIn?.track(scale);
  }

  /** Time-in-object sketch, when tracked and non-empty. */
  timeInSketch(): Sketch | null {
    return this.timeIn?.sketch() ?? null;
  }

  resetStats(t: number): void {
    this.entered = 0;
    this.exited = 0;
    this.dropped = 0;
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
      dropped: this.dropped,
    };
  }
}

/** `remove` of an object entities only pass through: no entity is ever inside it. */
export function holdsNothing(node: FlowNode, e: Entity): never {
  throw new TorvelError("internal", `${node.id} holds no entities, yet entity ${e.id} is in it`);
}

export function finiteOrNull(capacity: number): number | null {
  return Number.isFinite(capacity) ? capacity : null;
}
