import type { EntityActivity, ObjectId, ObjectState } from "@unbuilt/contracts";
import { type EntityView, Phase, type SimContext } from "../context.ts";
import { Deque } from "../deque.ts";
import type { Entity } from "../entity.ts";
import type { Pcg32 } from "../rng.ts";
import { sampleTicks, type TickDistribution } from "../sampling.ts";
import { FlowNode, finiteOrNull } from "./flow-node.ts";

interface Timed {
  readonly entity: Entity;
  readonly start: number;
  readonly end: number;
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
 * of readiness, until downstream accepts it. Capacity counts both.
 */
export class TimedBufferNode extends FlowNode {
  private readonly active = new Set<Timed>();
  private readonly ready = new Deque<Entity>();
  private blocked = false;
  private readonly rng: Pcg32;

  private readonly timedKind: TimedKind;
  private readonly duration: TickDistribution | null;
  private readonly cap: number;

  constructor(
    ctx: SimContext,
    id: ObjectId,
    timedKind: TimedKind,
    duration: TickDistribution | null,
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
    const d = sampleTicks(this.duration, this.rng);
    const item: Timed = { entity: e, start: ctx.now, end: ctx.now + d };
    this.active.add(item);
    ctx.schedule(d, Phase.Departure, this.id, () => this.done(item));
  }

  private done(item: Timed): void {
    this.active.delete(item);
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
    for (const t of this.active) {
      const span = t.end - t.start;
      out.push({ entity: t.entity, activity, progress: span > 0 ? (now - t.start) / span : 1 });
    }
    const readyActivity: EntityActivity = this.timedKind === "storage" ? "waiting" : "blocked";
    for (const entity of this.ready) out.push({ entity, activity: readyActivity, progress: null });
  }

  capacity(): number | null {
    return finiteOrNull(this.cap);
  }
}
