import {
  type ObjectId,
  type ObjectMetrics,
  type ObjectState,
  TorvelError,
} from "@torvel/contracts";
import { type Dispatchable, Phase, type SimContext, type SimEvent } from "../../context.ts";
import type { Decider, DecisionRequest } from "../../decisions.ts";
import type { EngineNodeOfKind } from "../../engine-model.ts";
import type { Entity } from "../../entity.ts";
import { evaluate, MISSING } from "../../expr/index.ts";
import { rankOf } from "../../priority.ts";
import type { Pcg32 } from "../../rng.ts";
import { TimeWeighted } from "../../stats.ts";
import { WaitList } from "../../wait-list.ts";
import { either, type Wait, type Waits, type WaitsFor } from "../../waits-for.ts";
import { FlowNode, holdsNothing, MS_TO_S } from "../flow-node.ts";
import { chargeSeconds } from "./battery.ts";
import type { EngineZoneSpan } from "./index.ts";
import { Profile, secondsToTicks, sliceStretches } from "./kinematics.ts";
import { type TurnLeg, turnTo } from "./turn.ts";
import { Zones } from "./zones.ts";

/** What a Fleet Transport asks of its fleet, and is told back. */
export interface Hauler extends Dispatchable {
  readonly id: ObjectId;
  readonly pickup: number;
  readonly dropoff: number;
  /** Ticks the vehicle takes to load and to unload one entity. */
  loadTicks(e: Entity): number;
  unloadTicks(e: Entity): number;
  /** A vehicle took `e` on. */
  loaded(e: Entity): void;
  /** `e` is unloaded at the drop-off; true when the next object took it at once. */
  unloaded(e: Entity): boolean;
}

interface Job {
  readonly hauler: Hauler;
  readonly entity: Entity;
  /** Request order, for ties. */
  readonly seq: number;
  /** The vehicle an outside policy chose while it was busy; it serves this job next. */
  reservedFor: Vehicle | null;
}

type Activity =
  | "free"
  | "toPickup"
  | "loading"
  | "toDropoff"
  | "unloading"
  | "blocked"
  | "parking"
  | "toCharger"
  | "waitingCharger"
  | "charging";

/** What a drive follows from rest to rest: a route between two sites, or one motion of a turn. */
interface Course extends TurnLeg {
  readonly metres: number;
}

/** A drive under way: how far along its course the vehicle stands and which zone it meets next. */
interface Drive {
  /** The sites of the route it drives; null for a turn, which is never sent elsewhere. */
  readonly between: { readonly from: number; readonly to: number } | null;
  readonly to: number;
  course: Course;
  /** Courses still to follow after this one: a turn's way on after its way back. */
  rest: readonly Course[];
  /** Metres the battery pays for when the drive ends. */
  readonly metres: number;
  pos: number;
  next: number;
  /** Zones taken on this drive and not yet being left. */
  held: EngineZoneSpan[];
  /** Zones being left: each is freed by its event, when the vehicle reaches the zone's end. */
  leaving: { readonly span: EngineZoneSpan; readonly event: SimEvent }[];
  /** Zones kept from a drive given up; freed on this drive's first motion unless it takes them. */
  carried: number[];
  readonly then: () => void;
  /** The motion log's walk for the motion under way, cut short if the vehicle is sent elsewhere. */
  walk: number | null;
  /** The motion under way: when it started, from where, its profile and the event that ends it. */
  legStart: number;
  legFrom: number;
  profile: Profile | null;
  arrival: SimEvent | null;
}

/** A drive along a route between two sites: one a vehicle may be sent elsewhere from. */
type RouteDrive = Drive & { readonly between: NonNullable<Drive["between"]> };

const onRoute = (d: Drive): d is RouteDrive => d.between !== null;

/** A place a vehicle on a job stops at, and the loads it picks up or drops off there, in order. */
interface Stop {
  readonly site: number;
  readonly pickup: boolean;
  readonly jobs: Job[];
}

/** The pickups, then the drop-offs, of `jobs`: each place once, in the order its first job came. */
function planStops(jobs: readonly Job[]): Stop[] {
  const stops: Stop[] = [];
  const add = (site: number, pickup: boolean, job: Job) => {
    const known = stops.find((s) => s.site === site && s.pickup === pickup);
    if (known) known.jobs.push(job);
    else stops.push({ site, pickup, jobs: [job] });
  };
  for (const j of jobs) add(j.hauler.pickup, true, j);
  for (const j of jobs) add(j.hauler.dropoff, false, j);
  return stops;
}

/** A vehicle of a fleet; stopped for a zone or blocked at a drop-off, it waits in the graph. */
class Vehicle implements WaitsFor {
  activity: Activity = "free";
  site = 0;
  freeSince = 0;
  /** The loads of the job under way, from dispatch until the last is dropped off. */
  jobs: readonly Job[] = [];
  stops: Stop[] = [];
  /** The load the vehicle waits with at a full drop-off, and the rest still to unload there. */
  blocked: { readonly stop: Stop; readonly at: number } | null = null;
  reserved: Job | null = null;
  drive: Drive | null = null;
  waitingFor: number | null = null;
  level: number;

  readonly number: number;
  readonly label: string;
  readonly object: string;
  private readonly zones: Zones<Vehicle>;

  constructor(fleet: string, number: number, level: number, zones: Zones<Vehicle>) {
    this.number = number;
    this.level = level;
    this.label = `vehicle ${number} of "${fleet}"`;
    this.object = fleet;
    this.zones = zones;
  }

  /** The vehicle holding the zone it stopped for; room for its load while blocked; else moving. */
  waitsFor(): Waits {
    if (this.waitingFor !== null) {
      const holder = this.zones.holder(this.waitingFor);
      const zone = this.zones.name(this.waitingFor);
      return holder === null ? null : [{ kind: "zone", on: holder, zone }];
    }
    const load = this.blocked?.stop.jobs[this.blocked.at];
    return this.activity === "blocked" && load !== undefined
      ? either(WaitList.roomFor(load.entity))
      : null;
  }
}

type Spec = EngineNodeOfKind<"fleet">;

/**
 * A fleet's vehicles (docs/simulation-semantics.md, "Fleets"). Not a place entities enter: the
 * Fleet Transports that use it hold their entities. It pairs requests with free vehicles at the
 * dispatch phase, times every drive with the vehicle's motion profile, keeps zones under zone
 * control, and charges batteries. Its occupancy is the vehicles on a job.
 */
export class FleetNode extends FlowNode implements Decider {
  readonly options: Decider["options"];
  private readonly vehicles: Vehicle[];
  private readonly movers: readonly WaitsFor[];
  private readonly pending: Job[] = [];
  private seq = 0;
  /** Empty drive ticks between sites: `emptyTicks[from][to]`. */
  private readonly emptyTicks: readonly (readonly number[])[];
  private readonly zones: Zones<Vehicle>;
  private readonly rng: Pcg32;
  private chargersInUse = 0;
  private readonly chargeQueue: Vehicle[] = [];
  private asked = false;
  private readonly busy = new TimeWeighted(0);
  private readonly driving = new TimeWeighted(0);
  /** Vehicles charging or waiting for a charger: out of service, like off shift. */
  private readonly unavailable = new TimeWeighted(0);

  private readonly spec: Spec;

  constructor(ctx: SimContext, spec: Spec) {
    super(ctx, spec.id, "fleet", false);
    this.spec = spec;
    const level = spec.battery?.initial ?? 100;
    this.zones = new Zones(spec.zones);
    this.vehicles = Array.from(
      { length: spec.vehicles },
      (_, i) => new Vehicle(spec.id, i + 1, level, this.zones),
    );
    this.emptyTicks = spec.routes.map((row) =>
      row.map((r) => secondsToTicks(new Profile(r.stretches, spec.kinematics).seconds)),
    );
    this.rng = ctx.stream(spec.id, "dispatch");
    this.movers = [this, ...this.vehicles];
    this.options = this.vehicles.map((v) => ({
      id: spec.id,
      vehicle: v.number,
      load: () => v.jobs.length + (v.reserved === null ? 0 : 1),
      canAccept: () => v.activity === "free",
    }));
  }

  override start(): void {
    for (const v of this.vehicles) if (this.low(v)) this.charge(v);
  }

  /** `e` at `hauler` needs carrying. */
  request(hauler: Hauler, e: Entity): void {
    this.pending.push({ hauler, entity: e, seq: this.seq++, reservedFor: null });
    this.ctx.requestDispatch(this);
  }

  /** Withdraws `e`'s request if no vehicle was sent for it yet; whether it was waiting. */
  withdraw(e: Entity): boolean {
    const at = this.pending.findIndex((j) => j.entity === e);
    if (at < 0) return false;
    const [job] = this.pending.splice(at, 1);
    if (job?.reservedFor) job.reservedFor.reserved = null;
    return true;
  }

  /** Empty drive seconds from where vehicle `option` stands to the request's pickup, if it is free. */
  travelSeconds(request: DecisionRequest, option: number): number | null {
    const v = this.vehicles[option];
    const job = this.pending.find((j) => j.entity === request.entity);
    if (v === undefined || job === undefined || v.activity !== "free") return null;
    return (this.emptyTicks[v.site]?.[job.hauler.pickup] ?? 0) / 1000;
  }

  override dispatch(): void {
    if (this.asked) return;
    for (;;) {
      for (const v of this.vehicles) {
        if (v.activity === "free" && v.reserved !== null) this.assign(v.reserved, v);
      }
      const free = this.vehicles.filter((v) => v.activity === "free" || this.turnable(v));
      const open = this.pending.filter((j) => j.reservedFor === null);
      if (free.length === 0 || open.length === 0) break;
      const job = this.pickJob(open);
      const decisions = this.ctx.decisions;
      if (this.spec.dispatch.kind === "external" && decisions !== null) {
        this.asked = true;
        decisions.ask({ router: this, from: job.hauler, entity: job.entity });
        return;
      }
      this.assign(job, this.pickVehicle(job, free));
    }
    if (this.spec.parkHome) {
      for (const v of this.vehicles) if (v.activity === "free" && v.site !== 0) this.park(v);
    }
  }

  /** An outside policy's choice for the oldest request (`decisions`). */
  choose(request: DecisionRequest, option: number): void {
    this.asked = false;
    const job = this.pending.find((j) => j.entity === request.entity);
    const v = this.vehicles[option];
    if (job === undefined || v === undefined) return;
    if (v.activity === "free") this.assign(job, v);
    else if (v.reserved === null) {
      v.reserved = job;
      job.reservedFor = v;
    }
    this.ctx.requestDispatch(this);
  }

  /** What `hauler`'s entities wait for: the vehicle carrying each, or any vehicle for one not sent yet. */
  carrying(hauler: Hauler, entities: Iterable<Entity>): readonly Wait[] {
    const out: Wait[] = [];
    for (const e of entities) {
      const v = this.vehicles.find((x) =>
        x.jobs.some((j) => j.hauler === hauler && j.entity === e),
      );
      if (v !== undefined) out.push({ kind: "vehicle", on: v });
      else for (const any of this.vehicles) out.push({ kind: "vehicle", on: any });
    }
    return out;
  }

  /** The waiting entity `e` was taken by the next object: its vehicle's job is done. */
  delivered(e: Entity): void {
    const v = this.vehicles.find((x) => x.blocked?.stop.jobs[x.blocked.at]?.entity === e);
    const blocked = v?.blocked;
    if (v === undefined || blocked == null)
      throw new TorvelError("internal", `${this.id}: no vehicle carries ${e.id}`);
    v.blocked = null;
    this.unloadAt(v, blocked.stop, blocked.at + 1);
  }

  // ---------------------------------------------------------------- dispatch rules

  private pickJob(open: readonly Job[]): Job {
    const d = this.spec.dispatch;
    if (d.kind !== "priority" && d.kind !== "expression") return open[0] as Job;
    let best = open[0] as Job;
    let bestRank = this.rank(best);
    for (const j of open.slice(1)) {
      const r = this.rank(j);
      if (r > bestRank) {
        best = j;
        bestRank = r;
      }
    }
    return best;
  }

  private rank(j: Job): number {
    const d = this.spec.dispatch;
    if (d.kind === "priority") return rankOf(d.priority, j.entity);
    if (d.kind !== "expression") return 0;
    const v = evaluate(
      d.field.expr,
      { entity: j.entity, now: this.ctx.now, rng: this.rng },
      d.field.where,
    );
    return v === MISSING || typeof v !== "number" ? Number.NEGATIVE_INFINITY : v;
  }

  private pickVehicle(job: Job, free: readonly Vehicle[]): Vehicle {
    let best = free[0] as Vehicle;
    const cost = (v: Vehicle) =>
      this.spec.dispatch.kind === "fifo"
        ? v.freeSince
        : this.turnable(v)
          ? this.turnTicks(v.drive, job.hauler.pickup)
          : (this.emptyTicks[v.site]?.[job.hauler.pickup] ?? 0);
    for (const v of free.slice(1)) if (cost(v) < cost(best)) best = v;
    return best;
  }

  // ---------------------------------------------------------------- jobs

  /** `v` takes `job` and, with room for more loads, the next waiting requests by the rule. */
  private assign(job: Job, v: Vehicle): void {
    if (v.reserved === job) v.reserved = null;
    const jobs = [job];
    this.take(job);
    for (;;) {
      const open = this.pending.filter((j) => j.reservedFor === null);
      if (jobs.length >= this.spec.loads || open.length === 0) break;
      const next = this.pickJob(open);
      this.take(next);
      jobs.push(next);
    }
    v.jobs = jobs;
    v.stops = planStops(jobs);
    this.entered++;
    this.adjustOccupancy(1);
    this.busy.add(this.ctx.now, 1);
    for (const j of jobs) this.ctx.record("dispatch", j.hauler.id, j.entity);
    this.next(v);
  }

  private take(job: Job): void {
    const at = this.pending.indexOf(job);
    if (at >= 0) this.pending.splice(at, 1);
    job.reservedFor = null;
  }

  /** `v` drives to its next stop, or is done when none is left. */
  private next(v: Vehicle): void {
    const stop = v.stops.shift();
    if (stop === undefined) {
      this.finish(v);
      return;
    }
    v.activity = stop.pickup ? "toPickup" : "toDropoff";
    this.go(v, stop.site, () =>
      stop.pickup ? this.loadAt(v, stop, 0) : this.unloadAt(v, stop, 0),
    );
  }

  private loadAt(v: Vehicle, stop: Stop, at: number): void {
    const job = stop.jobs[at];
    if (job === undefined) {
      this.next(v);
      return;
    }
    v.activity = "loading";
    this.after(job.hauler.loadTicks(job.entity), () => {
      job.hauler.loaded(job.entity);
      this.ctx.entered(this.id, job.entity, v.number);
      this.loadAt(v, stop, at + 1);
    });
  }

  private unloadAt(v: Vehicle, stop: Stop, at: number): void {
    const job = stop.jobs[at];
    if (job === undefined) {
      this.next(v);
      return;
    }
    v.activity = "unloading";
    this.after(job.hauler.unloadTicks(job.entity), () => {
      if (job.hauler.unloaded(job.entity)) this.unloadAt(v, stop, at + 1);
      else {
        v.activity = "blocked";
        v.blocked = { stop, at };
      }
    });
  }

  private finish(v: Vehicle): void {
    v.jobs = [];
    this.exited++;
    this.adjustOccupancy(-1);
    this.busy.add(this.ctx.now, -1);
    this.free(v);
  }

  /** `v` has nothing to do: charge if low, else wait for the next dispatch round. */
  private free(v: Vehicle): void {
    if (this.low(v)) {
      this.charge(v);
      return;
    }
    v.activity = "free";
    v.freeSince = this.ctx.now;
    this.ctx.changed(this);
    this.ctx.requestDispatch(this);
  }

  private park(v: Vehicle): void {
    v.activity = "parking";
    this.go(v, 0, () => this.free(v));
  }

  // ---------------------------------------------------------------- battery

  private low(v: Vehicle): boolean {
    const b = this.spec.battery;
    return b !== null && v.level < b.rechargeBelow;
  }

  private charge(v: Vehicle): void {
    v.activity = "toCharger";
    this.go(v, 0, () => {
      this.unavailable.add(this.ctx.now, 1);
      v.activity = "waitingCharger";
      this.chargeQueue.push(v);
      this.nextCharge();
    });
  }

  private nextCharge(): void {
    const b = this.spec.battery;
    if (b === null) return;
    while (this.chargersInUse < b.chargers) {
      const v = this.chargeQueue.shift();
      if (v === undefined) return;
      this.chargersInUse++;
      v.activity = "charging";
      this.ctx.record("chargeStart", this.id, null);
      this.after(secondsToTicks(chargeSeconds(v.level, b.chargeTo, b)), () => {
        v.level = b.chargeTo;
        this.chargersInUse--;
        this.unavailable.add(this.ctx.now, -1);
        this.ctx.record("chargeEnd", this.id, null);
        this.nextCharge();
        this.free(v);
      });
    }
  }

  // ---------------------------------------------------------------- driving

  private after(ticks: number, then: () => void): SimEvent {
    return this.ctx.schedule(ticks, Phase.Departure, this, then);
  }

  /** The route from site `from` to `to` as a course, drawn as one walk between them. */
  private courseOf(from: number, to: number): Course {
    const r = this.spec.routes[from]?.[to];
    if (r === undefined) throw new TorvelError("internal", `${this.id}: no route ${from}-${to}`);
    return { ...r, walks: [{ from, to, fromShare: 0, toShare: 1, at: 0 }] };
  }

  /**
   * Whether `v` may be sent elsewhere on its way: driving home to park along a route, not
   * stopped waiting for a zone.
   */
  private turnable(v: Vehicle): v is Vehicle & { drive: RouteDrive } {
    return (
      v.activity === "parking" && v.drive !== null && onRoute(v.drive) && v.waitingFor === null
    );
  }

  /** Where a vehicle on drive `d` would stop if it braked now: metres along, and braking ticks. */
  private stopping(d: Drive): { at: number; ticks: number } {
    if (d.profile === null) return { at: d.pos, ticks: 0 };
    const now = d.profile.stateAt((this.ctx.now - d.legStart) / 1000);
    const b = this.spec.kinematics.deceleration;
    return {
      at: Math.min(d.course.metres, d.legFrom + now.metres + (now.speed * now.speed) / (2 * b)),
      ticks: secondsToTicks(now.speed / b),
    };
  }

  /** Ticks for a turnable vehicle on drive `d` to stop and reach site `to`. */
  private turnTicks(d: RouteDrive, to: number): number {
    const stop = this.stopping(d);
    const t = turnTo(this.spec.routes, d.between.from, d.between.to, to, stop.at);
    const k = this.spec.kinematics;
    const back = t.back === null ? 0 : new Profile(t.back.stretches, k).seconds;
    return stop.ticks + secondsToTicks(back + new Profile(t.ahead.stretches, k).seconds);
  }

  /**
   * `v`, driving home, brakes to a stop and drives to site `to` by `turnTo`: backwards first if
   * it turns round, then on, each motion under zone control like any drive. Once stopped it
   * frees every zone it holds for the way home but the ones it stands in; those it keeps until
   * its first motion, which frees them unless the new way takes them too.
   */
  private redirect(v: Vehicle, d: RouteDrive, to: number, then: () => void): void {
    const stop = this.stopping(d);
    const turn = turnTo(this.spec.routes, d.between.from, d.between.to, to, stop.at);
    if (d.arrival) d.arrival.cancelled = true;
    if (d.walk !== null && d.profile !== null)
      this.ctx.cutWalk(d.walk, stop.ticks, stop.at / (d.course.metres || 1));
    for (const l of d.leaving) l.event.cancelled = true;
    const held = [...d.held, ...d.leaving.map((l) => l.span)];
    const standsIn = (z: EngineZoneSpan) => z.at < stop.at && stop.at < z.until;
    const course = (leg: TurnLeg): Course => ({
      ...leg,
      metres: leg.stretches.reduce((m, s) => m + s.metres, 0),
    });
    const [first, ...rest] = [...(turn.back === null ? [] : [turn.back]), turn.ahead].map(course);
    v.drive = {
      between: null,
      to,
      course: first as Course,
      rest,
      metres: stop.at + turn.metres,
      pos: 0,
      next: 0,
      held: [],
      leaving: [],
      carried: held.filter(standsIn).map((z) => z.zone),
      then,
      walk: null,
      legStart: this.ctx.now,
      legFrom: 0,
      profile: null,
      arrival: null,
    };
    this.after(stop.ticks, () => {
      for (const z of held) if (!standsIn(z)) this.freeZone(z.zone);
      this.leg(v);
    });
  }

  /** Frees `zone`; the vehicle waiting first for it moves on. */
  private freeZone(zone: number): void {
    const next = this.zones.release(zone);
    if (next !== null) this.leg(next);
  }

  /** `v` drives from where it stands to site `to`, then `then`. */
  private go(v: Vehicle, to: number, then: () => void): void {
    if (v.drive !== null) {
      // Only a turnable vehicle is dispatched while it drives (`dispatch`).
      if (!onRoute(v.drive))
        throw new TorvelError("internal", `${this.id}: vehicle ${v.number} sent off a turn`);
      this.redirect(v, v.drive, to, then);
      return;
    }
    const from = v.site;
    const course = this.courseOf(from, to);
    if (from === to || course.metres === 0) {
      then();
      return;
    }
    this.driving.add(this.ctx.now, 1);
    v.drive = {
      between: { from, to },
      to,
      course,
      rest: [],
      metres: course.metres,
      pos: 0,
      next: 0,
      held: [],
      leaving: [],
      carried: [],
      then,
      walk: null,
      legStart: this.ctx.now,
      legFrom: 0,
      profile: null,
      arrival: null,
    };
    this.leg(v);
  }

  /**
   * One motion from rest to rest: through every zone ahead that `v` can take now, to the end of
   * its course or to the edge of the first zone another vehicle holds, where it waits.
   */
  private leg(v: Vehicle): void {
    const d = v.drive;
    if (d === null) return;
    const c = d.course;
    const zones = c.zones;
    let reach = d.next;
    for (let z = zones[reach]; z !== undefined && this.zones.take(z.zone, v); z = zones[reach]) {
      d.held.push(z);
      reach++;
    }
    const blocked = zones[reach];
    if (blocked !== undefined && blocked.at <= d.pos) {
      this.zones.wait(blocked.zone, v);
      return;
    }
    for (const z of d.carried) if (!d.held.some((h) => h.zone === z)) this.freeZone(z);
    d.carried = [];
    const arrives = blocked === undefined;
    const stop = blocked === undefined ? c.metres : blocked.at;
    const profile = new Profile(sliceStretches(c.stretches, d.pos, stop), this.spec.kinematics);
    // A zone is freed when the vehicle reaches its end; one ending where the vehicle stops to
    // wait stays held until it moves on.
    const keep: EngineZoneSpan[] = [];
    for (const z of d.held) {
      if (!(z.until < stop || arrives)) {
        keep.push(z);
        continue;
      }
      const left = {
        span: z,
        event: this.after(secondsToTicks(profile.secondsAt(z.until - d.pos)), () => {
          d.leaving = d.leaving.filter((l) => l !== left);
          this.freeZone(z.zone);
        }),
      };
      d.leaving.push(left);
    }
    d.held = keep;
    d.legStart = this.ctx.now;
    d.legFrom = d.pos;
    d.profile = profile;
    d.walk = this.walkLeg(v, d, profile, stop);
    d.arrival = this.after(secondsToTicks(profile.seconds), () => {
      d.pos = stop;
      d.next = reach;
      d.profile = null;
      const [following, ...rest] = d.rest;
      if (arrives && following !== undefined) {
        d.course = following;
        d.rest = rest;
        d.pos = 0;
        d.next = 0;
      }
      if (!arrives || following !== undefined) {
        this.leg(v);
        return;
      }
      this.arrive(v, d);
    });
  }

  /**
   * Records the motion from `d.pos` to `stop` in the motion log: a walk for each part of the
   * course it covers, over the share of that part's way. Returns the walk starting now.
   */
  private walkLeg(v: Vehicle, d: Drive, profile: Profile, stop: number): number | null {
    const sites = this.spec.sites;
    const walks = d.course.walks;
    const ticksAt = (x: number) => secondsToTicks(profile.secondsAt(x - d.pos));
    let now: number | null = null;
    for (const [i, w] of walks.entries()) {
      const end = walks[i + 1]?.at ?? d.course.metres;
      const lo = Math.max(d.pos, w.at);
      const hi = Math.min(stop, end);
      if (hi <= lo) continue;
      const share = (x: number) =>
        w.fromShare + ((w.toShare - w.fromShare) * (x - w.at)) / (end - w.at);
      const record = () =>
        this.ctx.walked(
          this.id,
          sites[w.from] as string,
          sites[w.to] as string,
          ticksAt(hi) - ticksAt(lo),
          { fromShare: share(lo), toShare: share(hi) },
          v.number,
        );
      if (lo === d.pos) now = record();
      else this.after(ticksAt(lo), record);
    }
    return now;
  }

  private arrive(v: Vehicle, d: Drive): void {
    v.drive = null;
    v.site = d.to;
    this.driving.add(this.ctx.now, -1);
    const b = this.spec.battery;
    if (b !== null) v.level = Math.max(0, v.level - d.metres * b.usePerMetre);
    d.then();
  }

  // ---------------------------------------------------------------- FlowNode

  canAccept(): boolean {
    return false;
  }

  protected accept(e: Entity): void {
    holdsNothing(this, e);
  }

  protected remove(e: Entity): never {
    holdsNothing(this, e);
  }

  contents(): void {}

  capacity(): number | null {
    return this.spec.vehicles;
  }

  state(): ObjectState {
    if (this.occupancyNow > 0) return "busy";
    return this.unavailable.current >= this.spec.vehicles ? "offShift" : "idle";
  }

  override resetStats(t: number): void {
    super.resetStats(t);
    this.busy.reset(t);
    this.driving.reset(t);
    this.unavailable.reset(t);
  }

  override metrics(now: number, windowMs: number): ObjectMetrics {
    const base = super.metrics(now, windowMs);
    const n = this.spec.vehicles;
    const unitMs = n * windowMs;
    const busyMs = this.busy.integral(now);
    const inServiceMs = unitMs - this.unavailable.integral(now);
    return {
      ...base,
      timeInObject: null,
      utilization: {
        capacity: n,
        busyUnitSeconds: busyMs * MS_TO_S,
        availableSeconds: (inServiceMs / n) * MS_TO_S,
        calendar: unitMs > 0 ? busyMs / unitMs : null,
        scheduledAvailable: inServiceMs > 0 ? busyMs / inServiceMs : null,
        travel: unitMs > 0 ? this.driving.integral(now) / unitMs : null,
      },
    };
  }

  /** Entities ride in Fleet Transports, never here (vehicles wait for themselves). */
  waitsFor(): Waits {
    return null;
  }

  /** Its events drive, load and park the vehicles: they move every vehicle and itself. */
  override waiters(): readonly WaitsFor[] {
    return this.movers;
  }
}
