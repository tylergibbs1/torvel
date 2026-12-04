import type { ObjectId, ObjectMetrics, ObjectState } from "@torvel/contracts";
import type { EntityView, SimContext } from "../../context.ts";
import { atan2Deg } from "../../det-math.ts";
import type { Entity } from "../../entity.ts";
import { either, type Waits } from "../../waits-for.ts";
import { FlowNode } from "../flow-node.ts";
import { type Leg, tripTicks, UnitUse } from "./units.ts";

/** A place round the mast: metres out from it (r) and degrees from the jib's own x axis (phi). */
export interface JibPlace {
  readonly r: number;
  readonly phi: number;
}

/** How the hook moves in and out: a trolley along the arm, or the boom luffing (degrees/s). */
export type EngineJibReach =
  | { readonly kind: "trolley"; readonly speed: number }
  | { readonly kind: "luff"; readonly speed: number; readonly boom: number };

export interface EngineJib {
  readonly id: ObjectId;
  readonly next: number;
  /** Degrees per second. */
  readonly slew: number;
  readonly reach: EngineJibReach;
  /** Metres per second, and metres the hook goes down and up at each pick and drop. */
  readonly hoist: number;
  readonly lift: number;
  readonly simultaneous: boolean;
  /** Where the hook rests before its first job. */
  readonly start: JibPlace;
  readonly pickups: readonly ({ readonly from: ObjectId } & JibPlace)[];
  readonly drop: JibPlace;
}

interface Job {
  readonly entity: Entity;
  readonly pickup: JibPlace;
}

type Status =
  | { readonly kind: "idle" }
  | { readonly kind: "job"; readonly entity: Entity }
  /** At the drop with a load the next object refused. */
  | { readonly kind: "holding"; readonly entity: Entity };

/** The turn from `a` to `b` the short way round, degrees in [-180, 180). */
const turn = (a: number, b: number) => ((((b - a) % 360) + 540) % 360) - 180;

/**
 * A jib crane (docs/simulation-semantics.md, "Storage and lifting"): the arm slews round its mast,
 * the hook moves in and out by trolley or by luffing the boom, and hoists at each pick and drop.
 * Jobs run one at a time in arrival order.
 */
export class JibNode extends FlowNode {
  private readonly spec: EngineJib;
  private readonly waiting: Job[] = [];
  private readonly unit: UnitUse;
  /** The hook's place; `phi` is unwound (it keeps counting past ±180) so replays turn smoothly. */
  private at: JibPlace;
  private status: Status = { kind: "idle" };

  constructor(ctx: SimContext, spec: EngineJib) {
    super(ctx, spec.id, "jib", true);
    this.spec = spec;
    this.at = spec.start;
    this.unit = new UnitUse(ctx, this, 1);
  }

  canAccept(): boolean {
    return true;
  }

  protected accept(e: Entity): void {
    const from = e.location?.id;
    const pickup = this.spec.pickups.find((p) => p.from === from) ?? this.spec.drop;
    this.markEnter(e);
    this.ctx.record("enter", this.id, e);
    this.waiting.push({ entity: e, pickup });
    this.ctx.requestDispatch(this);
  }

  /** The boom's angle above horizontal, degrees, with the hook `r` out. */
  private luffAngle(boom: number, r: number): number {
    return atan2Deg(Math.sqrt(Math.max(0, boom * boom - r * r)), r);
  }

  /** Seconds from `a` to `b`: slewing and reaching overlap, or follow. */
  private seconds(a: JibPlace, b: JibPlace): number {
    const slew = Math.abs(turn(a.phi, b.phi)) / this.spec.slew;
    const reach = this.spec.reach;
    const out =
      reach.kind === "trolley"
        ? Math.abs(b.r - a.r) / reach.speed
        : Math.abs(this.luffAngle(reach.boom, b.r) - this.luffAngle(reach.boom, a.r)) / reach.speed;
    return this.spec.simultaneous ? Math.max(slew, out) : slew + out;
  }

  /** A leg from the hook's place to `to`, recorded as [phi, r, 0] in the jib's own terms. */
  private go(to: JibPlace): Leg {
    const from = this.at;
    const phi = from.phi + turn(from.phi, to.phi);
    this.at = { r: to.r, phi };
    return {
      ticks: tripTicks(this.seconds(from, to)),
      travel: true,
      move: { unit: 0, from: [from.phi, from.r, 0], to: [phi, to.r, 0] },
    };
  }

  private hoist(): Leg[] {
    const ticks = tripTicks(this.spec.lift / this.spec.hoist);
    const { phi, r } = this.at;
    const up = [phi, r, 0] as const;
    const down = [phi, r, -this.spec.lift] as const;
    return [
      { ticks, travel: false, move: { unit: 0, from: up, to: down } },
      { ticks, travel: false, move: { unit: 0, from: down, to: up } },
    ];
  }

  override dispatch(): void {
    if (this.status.kind === "holding") {
      if (!this.forward(this.status.entity)) return;
      this.release();
    }
    if (this.status.kind !== "idle") return;
    const job = this.waiting.shift();
    if (job === undefined) return;
    this.status = { kind: "job", entity: job.entity };
    this.unit.begin();
    this.ctx.changed(this);
    const legs = [this.go(job.pickup), ...this.hoist(), this.go(this.spec.drop), ...this.hoist()];
    this.unit.run(legs, () => {
      this.ctx.record("finish", this.id, job.entity);
      if (this.forward(job.entity)) this.release();
      else {
        this.status = { kind: "holding", entity: job.entity };
        this.ctx.changed(this);
      }
    });
  }

  private release(): void {
    this.status = { kind: "idle" };
    this.unit.end();
    this.ctx.changed(this);
    this.ctx.requestDispatch(this);
  }

  protected remove(e: Entity): void {
    const at = this.waiting.findIndex((j) => j.entity === e);
    if (at >= 0) this.waiting.splice(at, 1);
  }

  /** A jib holding a refused load waits for room for it once its own job has ended. */
  waitsFor(): Waits {
    if (this.unit.running || this.status.kind !== "holding") return null;
    return either(this.roomFor(this.status.entity));
  }

  state(): ObjectState {
    if (this.status.kind === "holding") return "blocked";
    return this.unit.inUse > 0 ? "busy" : "idle";
  }

  contents(out: EntityView[]): void {
    for (const j of this.waiting)
      out.push({ entity: j.entity, activity: "waiting", progress: null });
    const s = this.status;
    if (s.kind === "job") out.push({ entity: s.entity, activity: "moving", progress: null });
    if (s.kind === "holding") out.push({ entity: s.entity, activity: "blocked", progress: null });
  }

  capacity(): number | null {
    return null;
  }

  override resetStats(t: number): void {
    super.resetStats(t);
    this.unit.reset(t);
  }

  override metrics(now: number, windowMs: number): ObjectMetrics {
    return this.unit.metrics(super.metrics(now, windowMs), now, windowMs);
  }
}
