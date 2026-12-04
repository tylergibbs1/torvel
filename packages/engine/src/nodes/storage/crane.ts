import type { ObjectId, ObjectMetrics, ObjectState } from "@torvel/contracts";
import type { EntityView, SimContext } from "../../context.ts";
import type { Entity } from "../../entity.ts";
import { either, type Waits } from "../../waits-for.ts";
import { FlowNode } from "../flow-node.ts";
import { type Leg, tripTicks, UnitUse } from "./units.ts";

/** A place under the crane: metres along the runway (u) and across it (v). */
export interface CranePlace {
  readonly u: number;
  readonly v: number;
}

export interface EngineCrane {
  readonly id: ObjectId;
  readonly next: number;
  readonly cranes: 1 | 2;
  /** Runway length and span, metres. */
  readonly runway: number;
  readonly span: number;
  readonly clearance: number;
  /** Metres per second. */
  readonly bridge: number;
  readonly trolley: number;
  readonly hoist: number;
  /** Metres the hook goes down and up at each pick and drop. */
  readonly lift: number;
  readonly simultaneous: boolean;
  /** Where loads are picked up, by the object that fed them. */
  readonly pickups: readonly ({ readonly from: ObjectId } & CranePlace)[];
  readonly drop: CranePlace;
}

interface Job {
  readonly entity: Entity;
  readonly pickup: CranePlace;
}

type Status =
  | { readonly kind: "idle" }
  /** On a job, or waiting for the other crane to move aside first; `lo..hi` is its stretch. */
  | { readonly kind: "job"; readonly lo: number; readonly hi: number; readonly entity: Entity }
  | { readonly kind: "aside"; readonly lo: number; readonly hi: number }
  /** At the drop with a load the next object refused. */
  | { readonly kind: "holding"; readonly entity: Entity };

interface Bridge {
  u: number;
  v: number;
  status: Status;
}

const IDLE: Status = { kind: "idle" };

/**
 * One or two overhead bridge cranes on one runway (docs/simulation-semantics.md, "Storage and
 * lifting"): bridge and trolley travel, hoisting at each pick and drop, and two cranes that keep
 * `clearance` apart by waiting for or pushing aside the other.
 */
export class CraneNode extends FlowNode {
  private readonly spec: EngineCrane;
  private readonly bridges: Bridge[];
  private readonly waiting: Job[] = [];
  private readonly units: UnitUse;

  constructor(ctx: SimContext, spec: EngineCrane) {
    super(ctx, spec.id, "crane", true);
    this.spec = spec;
    this.bridges = Array.from({ length: spec.cranes }, (_, k) => ({
      u: k === 0 ? 0 : spec.runway,
      v: 0,
      status: IDLE,
    }));
    this.units = new UnitUse(ctx, this, spec.cranes);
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

  private travel(from: CranePlace, to: CranePlace): number {
    const along = Math.abs(to.u - from.u) / this.spec.bridge;
    const across = Math.abs(to.v - from.v) / this.spec.trolley;
    return tripTicks(this.spec.simultaneous ? Math.max(along, across) : along + across);
  }

  private reaches(k: number, job: Job): boolean {
    if (this.spec.cranes === 1) return true;
    const { u: p } = job.pickup;
    const { u: d } = this.spec.drop;
    const c = this.spec.clearance;
    return k === 0 ? Math.max(p, d) <= this.spec.runway - c : Math.min(p, d) >= c;
  }

  override dispatch(): void {
    for (const b of this.bridges) {
      if (b.status.kind !== "holding" || !this.forward(b.status.entity)) continue;
      this.release(b);
    }
    for (let i = 0; i < this.waiting.length; ) {
      if (this.tryStart(this.waiting[i] as Job)) this.waiting.splice(i, 1);
      else i++;
    }
  }

  /** Starts `job` on an idle crane if the rules allow it now. */
  private tryStart(job: Job): boolean {
    const idle = this.bridges
      .map((b, k) => ({ b, k }))
      .filter(({ b, k }) => b.status.kind === "idle" && this.reaches(k, job))
      .sort((p, q) => Math.abs(p.b.u - job.pickup.u) - Math.abs(q.b.u - job.pickup.u) || p.k - q.k);
    const c = this.spec.clearance;
    for (const { b, k } of idle) {
      const lo = Math.min(b.u, job.pickup.u, this.spec.drop.u);
      const hi = Math.max(b.u, job.pickup.u, this.spec.drop.u);
      const other = this.bridges[1 - k];
      if (other === undefined || this.spec.cranes === 1) {
        this.run(b, k, job, lo, hi);
        return true;
      }
      const s = other.status;
      if (s.kind === "idle") {
        const target = k === 0 ? hi + c : lo - c;
        const inWay = k === 0 ? target > other.u : target < other.u;
        b.status = { kind: "job", lo, hi, entity: job.entity };
        this.units.begin();
        if (inWay) this.moveAside(other, 1 - k, target, () => this.run(b, k, job, lo, hi, true));
        else this.run(b, k, job, lo, hi, true);
        return true;
      }
      const [olo, ohi] = s.kind === "holding" ? [other.u, other.u] : [s.lo, s.hi];
      const clear = k === 0 ? hi + c <= olo : lo - c >= ohi;
      if (clear) {
        this.run(b, k, job, lo, hi);
        return true;
      }
    }
    return false;
  }

  private moveAside(b: Bridge, k: number, target: number, then: () => void): void {
    b.status = { kind: "aside", lo: Math.min(b.u, target), hi: Math.max(b.u, target) };
    this.units.begin();
    const from = [b.u, b.v, 0] as const;
    const ticks = tripTicks(Math.abs(target - b.u) / this.spec.bridge);
    this.units.run([{ ticks, travel: true, move: { unit: k, from, to: [target, b.v, 0] } }], () => {
      b.u = target;
      b.status = IDLE;
      this.units.end();
      this.ctx.changed(this);
      then();
      this.ctx.requestDispatch(this);
    });
  }

  private hoistLegs(k: number, at: CranePlace): Leg[] {
    const ticks = tripTicks(this.spec.lift / this.spec.hoist);
    const up = [at.u, at.v, 0] as const;
    const down = [at.u, at.v, -this.spec.lift] as const;
    return [
      { ticks, travel: false, move: { unit: k, from: up, to: down } },
      { ticks, travel: false, move: { unit: k, from: down, to: up } },
    ];
  }

  private run(b: Bridge, k: number, job: Job, lo: number, hi: number, begun = false): void {
    if (!begun) {
      b.status = { kind: "job", lo, hi, entity: job.entity };
      this.units.begin();
    }
    this.ctx.changed(this);
    const start = { u: b.u, v: b.v };
    const { pickup, drop } = { pickup: job.pickup, drop: this.spec.drop };
    const leg = (from: CranePlace, to: CranePlace): Leg => ({
      ticks: this.travel(from, to),
      travel: true,
      move: { unit: k, from: [from.u, from.v, 0], to: [to.u, to.v, 0] },
    });
    this.units.run(
      [
        leg(start, pickup),
        ...this.hoistLegs(k, pickup),
        leg(pickup, drop),
        ...this.hoistLegs(k, drop),
      ],
      () => {
        b.u = drop.u;
        b.v = drop.v;
        this.ctx.record("finish", this.id, job.entity);
        if (this.forward(job.entity)) this.release(b);
        else {
          b.status = { kind: "holding", entity: job.entity };
          this.ctx.changed(this);
        }
      },
    );
  }

  private release(b: Bridge): void {
    b.status = IDLE;
    this.units.end();
    this.ctx.changed(this);
    this.ctx.requestDispatch(this);
  }

  protected remove(e: Entity): void {
    const at = this.waiting.findIndex((j) => j.entity === e);
    if (at >= 0) this.waiting.splice(at, 1);
  }

  /**
   * Cranes holding a refused load wait for room for it, either one freeing them; a crane still
   * travelling or hoisting, or none holding, can move.
   */
  waitsFor(): Waits {
    if (this.units.running) return null;
    const held = this.bridges.flatMap((b) =>
      b.status.kind === "holding" ? [this.roomFor(b.status.entity)] : [],
    );
    return held.length === 0 ? null : either(...held);
  }

  state(): ObjectState {
    if (this.bridges.some((b) => b.status.kind === "holding")) return "blocked";
    return this.units.inUse > 0 ? "busy" : "idle";
  }

  contents(out: EntityView[]): void {
    for (const j of this.waiting)
      out.push({ entity: j.entity, activity: "waiting", progress: null });
    for (const b of this.bridges) {
      const s = b.status;
      if (s.kind === "job") out.push({ entity: s.entity, activity: "moving", progress: null });
      if (s.kind === "holding") out.push({ entity: s.entity, activity: "blocked", progress: null });
    }
  }

  capacity(): number | null {
    return null;
  }

  override resetStats(t: number): void {
    super.resetStats(t);
    this.units.reset(t);
  }

  override metrics(now: number, windowMs: number): ObjectMetrics {
    return this.units.metrics(super.metrics(now, windowMs), now, windowMs);
  }
}
