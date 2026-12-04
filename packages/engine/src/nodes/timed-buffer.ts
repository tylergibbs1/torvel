import type { EntityActivity, ObjectId, ObjectState } from "@torvel/contracts";
import { type EntityView, Phase, type SimContext, type SimEvent } from "../context.ts";
import { Deque } from "../deque.ts";
import type { Entity } from "../entity.ts";
import { type EngineTiming, sampleTiming } from "../expr/index.ts";
import type { Pcg32 } from "../rng.ts";
import { either, type Waits } from "../waits-for.ts";
import { FlowNode, finiteOrNull } from "./flow-node.ts";

/** An entity's timed stay: running toward `end`, or paused with `remaining` ticks to go. */
interface Timed {
  readonly entity: Entity;
  readonly span: number;
  start: number;
  end: number;
  clock:
    | { readonly kind: "running"; readonly event: SimEvent }
    | { readonly kind: "paused"; readonly remaining: number };
}

type TimedKind = "delay" | "transportLink" | "storage";

const ACTIVE_ACTIVITY: Record<TimedKind, EntityActivity> = {
  delay: "processing",
  transportLink: "moving",
  storage: "held",
};

/**
 * Shared behavior of delay, transport link and storage: each entity spends a
 * sampled time inside (none for storage without dwell), then waits, in order
 * of readiness, until downstream accepts it. Capacity counts both. A frozen
 * entity's time stops and resumes with what was left.
 */
export class TimedBufferNode extends FlowNode {
  private readonly active = new Map<Entity, Timed>();
  private readonly ready = new Deque<Entity>();
  private blocked = false;
  private readonly rng: Pcg32;

  private readonly timedKind: TimedKind;
  private readonly duration: EngineTiming | null;
  private readonly cap: number;

  constructor(
    ctx: SimContext,
    id: ObjectId,
    timedKind: TimedKind,
    duration: EngineTiming | null,
    cap: number,
  ) {
    super(ctx, id, timedKind, true);
    this.timedKind = timedKind;
    this.duration = duration;
    this.cap = cap;
    this.rng = ctx.stream(id, "duration");
  }

  canAccept(): boolean {
    return this.active.size + this.ready.length < this.cap;
  }

  protected accept(e: Entity): void {
    const ctx = this.ctx;
    this.markEnter(e);
    ctx.record("enter", this.id, e);
    if (this.duration === null) {
      this.ready.pushBack(e);
      ctx.requestDispatch(this);
      return;
    }
    const d = sampleTiming(this.duration, this.rng, e, ctx.now);
    const item: Timed = {
      entity: e,
      span: d,
      start: ctx.now,
      end: ctx.now + d,
      clock: { kind: "paused", remaining: d },
    };
    this.active.set(e, item);
    this.run(item, d);
  }

  private run(item: Timed, remaining: number): void {
    const event = this.ctx.schedule(remaining, Phase.Departure, this, () => this.done(item));
    item.start = this.ctx.now - (item.span - remaining);
    item.end = event.time;
    item.clock = { kind: "running", event };
  }

  override freeze(e: Entity): void {
    const item = this.active.get(e);
    if (item?.clock.kind !== "running") return;
    item.clock.event.cancelled = true;
    item.clock = { kind: "paused", remaining: item.end - this.ctx.now };
  }

  override thaw(e: Entity): void {
    const item = this.active.get(e);
    if (item?.clock.kind === "paused") this.run(item, item.clock.remaining);
    else this.ctx.requestDispatch(this);
  }

  protected remove(e: Entity): void {
    const item = this.active.get(e);
    if (item?.clock.kind === "running") item.clock.event.cancelled = true;
    if (!this.active.delete(e)) this.ready.remove(e);
  }

  private done(item: Timed): void {
    this.active.delete(item.entity);
    this.ctx.record("finish", this.id, item.entity);
    if (this.ready.length === 0 && this.forward(item.entity)) this.wakeUpstream();
    else {
      this.ready.pushBack(item.entity);
      this.blocked = true;
    }
  }

  override dispatch(): void {
    for (;;) {
      const e = this.ready.peekFront();
      if (e === undefined) break;
      if (!this.forward(e)) {
        this.blocked = true;
        return;
      }
      this.ready.popFront();
      this.wakeUpstream();
    }
    this.blocked = false;
  }

  /** A full delay, conveyor or storage blocks whatever feeds it. */
  override blocksUpstream(): boolean {
    return !this.canAccept();
  }

  state(): ObjectState {
    if (this.blocked && this.ready.length > 0) return "blocked";
    return this.occupancyNow > 0 ? "busy" : "idle";
  }

  contents(out: EntityView[]): void {
    const now = this.ctx.now;
    const activity = ACTIVE_ACTIVITY[this.timedKind];
    for (const t of this.active.values()) {
      const done = t.clock.kind === "running" ? now - t.start : t.span - t.clock.remaining;
      out.push({ entity: t.entity, activity, progress: t.span > 0 ? done / t.span : 1 });
    }
    const readyActivity: EntityActivity = this.timedKind === "storage" ? "waiting" : "blocked";
    for (const entity of this.ready) out.push({ entity, activity: readyActivity, progress: null });
  }

  capacity(): number | null {
    return finiteOrNull(this.cap);
  }

  /** The first ready entity waits for room; one still timed (or paused) can move by itself. */
  waitsFor(): Waits {
    return this.active.size > 0 ? null : either(this.roomFor(this.ready.peekFront()));
  }
}
