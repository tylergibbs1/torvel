import type { ObjectId, ObjectMetrics, ObjectState } from "@torvel/contracts";
import type { EntityView, SimContext } from "../../context.ts";
import type { Entity } from "../../entity.ts";
import { either, type Waits } from "../../waits-for.ts";
import { FlowNode } from "../flow-node.ts";
import { tripTicks, UnitUse } from "./units.ts";

export interface EngineLift {
  readonly id: ObjectId;
  readonly next: number;
  readonly cabin: number;
  /** Elevations, metres: where the cabin starts, and where every load goes. */
  readonly start: number;
  readonly to: number;
  /** The elevation each feeding object stands at. */
  readonly inputs: readonly { readonly from: ObjectId; readonly elevation: number }[];
  /** Metres per second. */
  readonly speed: number;
  readonly door: number;
}

interface Waiting {
  readonly entity: Entity;
  readonly elevation: number;
}

/**
 * A cabin between levels (docs/simulation-semantics.md, "Storage and lifting"): it fetches the
 * oldest waiting load's level, takes what fits from there, and delivers to the level it feeds.
 */
export class LiftNode extends FlowNode {
  private readonly spec: EngineLift;
  private readonly waiting: Waiting[] = [];
  /** Loads in the cabin; at the to-level once `arrived`. */
  private riding: Entity[] = [];
  private arrived = false;
  private elevation: number;
  private readonly cabin: UnitUse;

  constructor(ctx: SimContext, spec: EngineLift) {
    super(ctx, spec.id, "lift", true);
    this.spec = spec;
    this.elevation = spec.start;
    this.cabin = new UnitUse(ctx, this, 1);
  }

  canAccept(): boolean {
    return true;
  }

  protected accept(e: Entity): void {
    const from = e.location?.id;
    const elevation = this.spec.inputs.find((i) => i.from === from)?.elevation ?? this.spec.to;
    this.markEnter(e);
    this.ctx.record("enter", this.id, e);
    this.waiting.push({ entity: e, elevation });
    this.ctx.requestDispatch(this);
  }

  override dispatch(): void {
    if (this.arrived) {
      while (this.riding.length > 0) {
        if (!this.forward(this.riding[0] as Entity)) return;
        this.riding.shift();
      }
      this.arrived = false;
      this.cabin.end();
      this.ctx.changed(this);
    }
    if (this.cabin.inUse > 0) return;
    const head = this.waiting[0];
    if (head === undefined) return;
    const level = head.elevation;
    this.cabin.begin();
    this.ctx.changed(this);
    const fetch = tripTicks(Math.abs(level - this.elevation) / this.spec.speed);
    this.cabin.run(
      [
        {
          ticks: fetch,
          travel: true,
          move: { unit: 0, from: [0, 0, this.elevation], to: [0, 0, level] },
          after: () => {
            this.elevation = level;
            this.riding = [];
            for (let i = 0; i < this.waiting.length && this.riding.length < this.spec.cabin; ) {
              const w = this.waiting[i] as Waiting;
              if (w.elevation === level) {
                this.riding.push(w.entity);
                this.waiting.splice(i, 1);
              } else i++;
            }
          },
        },
        { ticks: this.spec.door, travel: false },
        {
          ticks: tripTicks(Math.abs(this.spec.to - level) / this.spec.speed),
          travel: true,
          move: { unit: 0, from: [0, 0, level], to: [0, 0, this.spec.to] },
          after: () => {
            this.elevation = this.spec.to;
          },
        },
        { ticks: this.spec.door, travel: false },
      ],
      () => {
        for (const e of this.riding) this.ctx.record("finish", this.id, e);
        this.arrived = true;
        this.dispatch();
      },
    );
  }

  protected remove(e: Entity): void {
    const at = this.waiting.findIndex((w) => w.entity === e);
    if (at >= 0) this.waiting.splice(at, 1);
    else this.riding = this.riding.filter((r) => r !== e);
  }

  /** A cabin at its to-level waits for room for its first load; otherwise it can still move. */
  waitsFor(): Waits {
    return this.arrived ? either(this.roomFor(this.riding[0])) : null;
  }

  state(): ObjectState {
    if (this.arrived) return "blocked";
    return this.cabin.inUse > 0 ? "busy" : "idle";
  }

  contents(out: EntityView[]): void {
    for (const w of this.waiting)
      out.push({ entity: w.entity, activity: "waiting", progress: null });
    const activity = this.arrived ? "blocked" : "moving";
    for (const entity of this.riding) out.push({ entity, activity, progress: null });
  }

  capacity(): number | null {
    return null;
  }

  override resetStats(t: number): void {
    super.resetStats(t);
    this.cabin.reset(t);
  }

  override metrics(now: number, windowMs: number): ObjectMetrics {
    return this.cabin.metrics(super.metrics(now, windowMs), now, windowMs);
  }
}
