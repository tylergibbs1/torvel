import type { ObjectState } from "@torvel/contracts";
import type { EntityView, SimContext } from "../context.ts";
import { Deque } from "../deque.ts";
import type { EngineNodeOfKind, EngineQueueDiscipline } from "../engine-model.ts";
import type { Entity } from "../entity.ts";
import { rankOf } from "../priority.ts";
import { FlowNode, finiteOrNull } from "./flow-node.ts";

/** Waiting entities in release order: `head` is the next to leave. */
interface Line extends Iterable<Entity> {
  readonly length: number;
  add(e: Entity): void;
  head(): Entity | undefined;
  removeHead(): void;
  remove(e: Entity): void;
}

function fifo(): Line {
  const items = new Deque<Entity>();
  return {
    get length() {
      return items.length;
    },
    add: (e) => items.pushBack(e),
    head: () => items.peekFront(),
    removeHead: () => void items.popFront(),
    remove: (e) => void items.remove(e),
    [Symbol.iterator]: () => items[Symbol.iterator](),
  };
}

function lifo(): Line {
  const items = new Deque<Entity>();
  return {
    get length() {
      return items.length;
    },
    add: (e) => items.pushBack(e),
    head: () => items.peekBack(),
    removeHead: () => void items.popBack(),
    remove: (e) => void items.remove(e),
    [Symbol.iterator]: () => items[Symbol.iterator](),
  };
}

/** Highest rank first; equal ranks first come, first served (insertion after equals). */
function byRank(discipline: Extract<EngineQueueDiscipline, { kind: "priority" }>): Line {
  const items: { readonly entity: Entity; readonly rank: number }[] = [];
  return {
    get length() {
      return items.length;
    },
    add(entity) {
      const rank = rankOf(discipline, entity);
      let lo = 0;
      let hi = items.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if ((items[mid]?.rank ?? 0) >= rank) lo = mid + 1;
        else hi = mid;
      }
      items.splice(lo, 0, { entity, rank });
    },
    head: () => items[0]?.entity,
    removeHead: () => void items.shift(),
    remove: (e) =>
      void items.splice(
        items.findIndex((i) => i.entity === e),
        1,
      ),
    *[Symbol.iterator]() {
      for (const i of items) yield i.entity;
    },
  };
}

function lineFor(d: EngineQueueDiscipline): Line {
  switch (d.kind) {
    case "fifo":
      return fifo();
    case "lifo":
      return lifo();
    case "priority":
      return byRank(d);
  }
}

/**
 * Buffer releasing entities by its discipline when downstream accepts. Full,
 * it refuses (`block`) or takes and removes the entity (`drop`); a dropping
 * queue with no places passes an entity straight on when the next object
 * admits it.
 */
export class QueueNode extends FlowNode {
  private readonly items: Line;
  private blocked = false;

  private readonly spec: EngineNodeOfKind<"queue">;

  constructor(ctx: SimContext, spec: EngineNodeOfKind<"queue">) {
    super(ctx, spec.id, "queue", true);
    this.spec = spec;
    this.items = lineFor(spec.discipline);
  }

  private get full(): boolean {
    return this.items.length >= this.spec.capacity;
  }

  canAccept(): boolean {
    return this.spec.whenFull === "drop" || !this.full;
  }

  protected accept(e: Entity): void {
    const ctx = this.ctx;
    if (this.spec.capacity === 0 && this.downstream?.admits(this, e) === true) {
      this.passThrough(e);
      return;
    }
    if (this.full) {
      this.dropped++;
      ctx.system.dropped++;
      ctx.retire(e);
      ctx.record("drop", this.id, e);
      return;
    }
    this.markEnter(e);
    this.items.add(e);
    ctx.record("enter", this.id, e);
    ctx.requestDispatch(this);
  }

  /** A queue with no places hands an entity on in the same step it arrives. */
  private passThrough(e: Entity): void {
    this.markEnter(e);
    this.ctx.record("enter", this.id, e);
    if (!this.forward(e)) throw new Error(`${this.id}: downstream refused an admitted entity`);
    this.ctx.system.queueWait.add(0);
  }

  override dispatch(): void {
    let freed = false;
    for (;;) {
      const e = this.items.head();
      if (e === undefined) break;
      const enteredAt = e.enteredAt;
      if (!this.forward(e)) {
        this.blocked = true;
        break;
      }
      this.items.removeHead();
      this.ctx.system.queueWait.add(this.ctx.now - enteredAt);
      freed = true;
    }
    if (this.items.length === 0) this.blocked = false;
    if (freed) this.wakeUpstream();
  }

  /** A queue's load includes the station it feeds, so an idle station attracts work. */
  override load(): number {
    return this.occupancyNow + (this.downstream?.occupancyNow ?? 0);
  }

  /**
   * A queue holding work is "busy" (its occupancy is the signal). It is "blocked"
   * only when its head was refused by a downstream object that is itself blocking,
   * never merely because the next station is busy, down or off shift.
   */
  state(): ObjectState {
    if (this.items.length === 0) return "idle";
    return this.blocked && this.downstream?.blocksUpstream() === true ? "blocked" : "busy";
  }

  /** A full blocking queue blocks whatever feeds it; a dropping one never does. */
  override blocksUpstream(): boolean {
    return !this.canAccept();
  }

  contents(out: EntityView[]): void {
    for (const entity of this.items) out.push({ entity, activity: "waiting", progress: null });
  }

  protected remove(e: Entity): void {
    this.items.remove(e);
  }

  capacity(): number | null {
    return finiteOrNull(this.spec.capacity);
  }
}
