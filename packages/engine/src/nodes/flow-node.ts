import {
  type FluidView,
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
import type { Wait, Waits, WaitsFor } from "../waits-for.ts";
import type { Resident } from "./resident.ts";

export const MS_TO_S = 1 / 1000;

/**
 * Base for every object entities pass through. Flow is push-based: a node
 * offers an entity with `downstream.receive(this, e)`. A refusal puts the
 * offer in the node's `WaitList`; refused offers get in by block time (FIFO),
 * before any newcomer, and freed capacity wakes the first in line with a
 * dispatch event (phase 3). An object that takes entities of different types
 * into separate places (Match, Assemble) keeps one line per place, so a full
 * place never holds up the others.
 */
export abstract class FlowNode implements Dispatchable, Observed, Resident {
  dispatchPending = false;
  historySlot = NOT_RECORDED;
  /** Refused offers by line (`lineOf`); most objects keep one. */
  private readonly lines: readonly WaitList[];
  private nextNode: FlowNode | null = null;
  protected entered = 0;
  protected exited = 0;
  /** Entities this object removed because it was full (queues set to drop). */
  protected dropped = 0;
  protected timedOut = 0;
  /** Private so every change goes through `adjustOccupancy`, which history sees. */
  private readonly occupancy = new TimeWeighted(0);
  protected readonly timeIn: SampleAccumulator | null;

  protected readonly ctx: SimContext;
  readonly id: ObjectId;
  readonly kind: ObjectKind;

  constructor(
    ctx: SimContext,
    id: ObjectId,
    kind: ObjectKind,
    tracksTimeIn: boolean,
    lineCount = 1,
  ) {
    this.ctx = ctx;
    this.id = id;
    this.kind = kind;
    this.timeIn = tracksTimeIn ? new SampleAccumulator() : null;
    this.lines = Array.from({ length: lineCount }, () => new WaitList(ctx, this));
  }

  get label(): string {
    return `"${this.id}"`;
  }

  get object(): string {
    return this.id;
  }

  private readonly self: readonly FlowNode[] = [this];

  /** Its own events move only itself. */
  waiters(): readonly WaitsFor[] | null {
    return this.self;
  }

  /**
   * What this object waits for when it cannot take an entity and no event of its own can change
   * that: the objects whose room its blocked entities wait for, the holders of units it needs.
   * Null while anything here can still move by itself. Read by the wait-for graph when an
   * instant ends (docs/simulation-semantics.md, "Deadlock").
   */
  abstract waitsFor(): Waits;

  /** Room wherever `e`'s refused offers wait; null when it was never refused (it can move). */
  protected roomFor(e: Entity | undefined): readonly Wait[] | null {
    return e === undefined ? null : WaitList.roomFor(e);
  }

  /** The line `e` waits in when refused: always 0 for an object with one line. */
  protected lineOf(_e: Entity): number {
    return 0;
  }

  private line(e: Entity): WaitList {
    const line = this.lines[this.lineOf(e)];
    if (line === undefined) throw new TorvelError("internal", `${this.id}: no line for ${e.id}`);
    return line;
  }

  /** Whether an offer of `e` from `from` would not jump its line here. */
  protected inTurn(from: Dispatchable, e: Entity): boolean {
    return this.line(e).isTurn(from);
  }

  /** When the first offer waiting in `line` was first refused; null when that line is empty. */
  protected lineHeadSince(line: number): number | null {
    return this.lines[line]?.headSince() ?? null;
  }

  /** Wire the nodes an object with several outputs chooses among (routers, diverts). */
  connectTargets(_resolve: (nodeIndex: number) => FlowNode): void {}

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
    return this.canAccept(e) && this.inTurn(from, e);
  }

  receive(from: Dispatchable, e: Entity): boolean {
    if (this.admits(from, e)) {
      WaitList.admitted(e);
      this.accept(e);
      this.ctx.accepted(this.id, e);
      // An entity that cannot go on (a Seize short of units) may have just stopped this object.
      this.ctx.stalled(this);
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
    this.line(e).add(from, e);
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

  /** Room may have freed up: the first offer in each line (or in line `only`) tries again. */
  protected wakeUpstream(only?: number): void {
    if (only !== undefined) this.lines[only]?.wake();
    else for (const l of this.lines) l.wake();
  }

  /** Schedule initial events. */
  start(): void {}

  /** What a fluid object holds and moves now; null for every other object. */
  fluidView(): FluidView | null {
    return null;
  }

  /** Retry pushing waiting entities downstream. */
  dispatch(): void {}

  /**
   * Offer `e` downstream. On success the leave is recorded here (exit count,
   * occupancy, time in object), measured before the receiver restamps the entity.
   */
  protected forward(e: Entity, to: FlowNode | null = this.nextNode): boolean {
    if (to === null) throw new Error(`${this.id} has no downstream connection`);
    // An entity waiting to get preempted units back stays where it is.
    if (e.reseizing !== null) return false;
    const enteredAt = e.enteredAt;
    if (!to.receive(this, e)) {
      this.ctx.stalled(this);
      return false;
    }
    this.markLeave(enteredAt);
    return true;
  }

  /** Records that an entity which entered at `enteredAt` left this object now. */
  protected markLeave(enteredAt: number): void {
    this.exited++;
    this.adjustOccupancy(-1);
    this.timeIn?.add(this.ctx.now - enteredAt);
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

  /** Entities that entered in the observation window so far (datasets read it). */
  get enteredCount(): number {
    return this.entered;
  }

  /** Entities that left in the observation window so far. */
  get exitedCount(): number {
    return this.exited;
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
    this.timedOut = 0;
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
      timedOut: this.timedOut,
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
