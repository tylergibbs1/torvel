import type { ObjectId, ObjectMetrics, ObjectState } from "@torvel/contracts";
import { type EntityView, Phase, type SimContext } from "../../context.ts";
import { Deque } from "../../deque.ts";
import type { Entity } from "../../entity.ts";
import { either, type Waits } from "../../waits-for.ts";
import { FlowNode } from "../flow-node.ts";
import { type Aisles, type Routing, type Stop, tourLength } from "./tours.ts";
import { tripTicks, UnitUse } from "./units.ts";

export interface EnginePickTour {
  readonly id: ObjectId;
  readonly next: number;
  readonly aisles: Aisles;
  /** The order attribute's index per entity type; null where the type lacks it. */
  readonly orderAttributeByType: readonly (number | null)[];
  /** Each order's lines (one stop per table row), by the order's key. */
  readonly orders: readonly { readonly key: number | string; readonly lines: readonly Stop[] }[];
  readonly routing: Routing;
  readonly batchSize: number;
  /** Ticks the oldest order waits before a smaller batch goes; null: never. */
  readonly maxWait: number | null;
  readonly pickers: number;
  /** Metres per second. */
  readonly speed: number;
  readonly pickTime: number;
  readonly setupTime: number;
}

const NO_LINES: readonly Stop[] = [];

/**
 * Orders picked in tours: orders wait in arrival order, a free picker takes a batch, walks the
 * routing heuristic's tour past every line and comes back, then the orders leave in order.
 */
export class PickTourNode extends FlowNode {
  private readonly spec: EnginePickTour;
  private readonly orderLines: ReadonlyMap<number | string, readonly Stop[]>;
  private readonly waiting = new Deque<Entity>();
  private readonly picking = new Set<Entity>();
  private readonly outbound = new Deque<Entity>();
  private readonly pickers: UnitUse;

  constructor(ctx: SimContext, spec: EnginePickTour) {
    super(ctx, spec.id, "pickTour", true);
    this.spec = spec;
    this.orderLines = new Map(spec.orders.map((o) => [o.key, o.lines]));
    this.pickers = new UnitUse(ctx, this, spec.pickers);
  }

  canAccept(): boolean {
    return true;
  }

  protected accept(e: Entity): void {
    this.markEnter(e);
    this.ctx.record("enter", this.id, e);
    this.waiting.pushBack(e);
    const wait = this.spec.maxWait;
    if (wait !== null)
      this.ctx.schedule(wait, Phase.Departure, this, () => this.ctx.requestDispatch(this));
    this.ctx.requestDispatch(this);
  }

  private linesOf(e: Entity): readonly Stop[] {
    const at = this.spec.orderAttributeByType[e.type];
    const key = at === null || at === undefined ? undefined : e.attrs[at];
    return (key === undefined ? undefined : this.orderLines.get(key)) ?? NO_LINES;
  }

  private due(): boolean {
    const head = this.waiting.peekFront();
    if (head === undefined) return false;
    if (this.waiting.length >= this.spec.batchSize) return true;
    const wait = this.spec.maxWait;
    return wait !== null && this.ctx.now - head.enteredAt >= wait;
  }

  override dispatch(): void {
    while (this.outbound.length > 0) {
      if (!this.forward(this.outbound.peekFront() as Entity)) break;
      this.outbound.popFront();
    }
    while (this.pickers.free > 0 && this.due()) {
      const batch: Entity[] = [];
      while (batch.length < this.spec.batchSize && this.waiting.length > 0)
        batch.push(this.waiting.popFront() as Entity);
      this.tour(batch);
    }
  }

  private tour(batch: readonly Entity[]): void {
    const stops = batch.flatMap((e) => this.linesOf(e));
    const walk = tripTicks(
      tourLength(this.spec.routing, this.spec.aisles, stops) / this.spec.speed,
    );
    for (const e of batch) this.picking.add(e);
    this.pickers.begin();
    this.ctx.changed(this);
    this.pickers.run(
      [
        { ticks: this.spec.setupTime, travel: false },
        { ticks: walk, travel: true },
        { ticks: this.spec.pickTime * stops.length, travel: false },
      ],
      () => {
        for (const e of batch) {
          this.picking.delete(e);
          this.ctx.record("finish", this.id, e);
          this.outbound.pushBack(e);
        }
        this.pickers.end();
        this.ctx.changed(this);
        this.dispatch();
      },
    );
  }

  protected remove(e: Entity): void {
    if (!this.waiting.remove(e)) this.outbound.remove(e);
    this.picking.delete(e);
  }

  /** Orders leave in order, so the first refused one waits for room; tours ending free nothing. */
  waitsFor(): Waits {
    return either(this.roomFor(this.outbound.peekFront()));
  }

  state(): ObjectState {
    if (this.pickers.inUse > 0) return "busy";
    return this.outbound.length > 0 ? "blocked" : "idle";
  }

  contents(out: EntityView[]): void {
    for (const entity of this.waiting) out.push({ entity, activity: "waiting", progress: null });
    for (const entity of this.picking) out.push({ entity, activity: "processing", progress: null });
    for (const entity of this.outbound) out.push({ entity, activity: "blocked", progress: null });
  }

  capacity(): number | null {
    return null;
  }

  override resetStats(t: number): void {
    super.resetStats(t);
    this.pickers.reset(t);
  }

  override metrics(now: number, windowMs: number): ObjectMetrics {
    return this.pickers.metrics(super.metrics(now, windowMs), now, windowMs);
  }
}
