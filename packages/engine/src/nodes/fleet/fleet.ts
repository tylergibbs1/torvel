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
import { type TurnWalk, turnTo } from "./turn.ts";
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

/** A drive under way: how far along its route the vehicle stands and which zone it meets next. */
interface Drive {
  readonly from: number;
  readonly to: number;
  pos: number;
  next: number;
  /** Zones taken on this drive and not yet freed. */
  held: EngineZoneSpan[];
  readonly then: () => void;
  /** The motion log's walk for the motion under way, cut short if the vehicle is sent elsewhere. */
  walk: number | null;
  /** The motion under way: when it started, its profile and the event that ends it. */
  legStart: number;
  profile: Profile | null;
  arrival: SimEvent | null;
}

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
  private readonly zones: Zones<Vehicle>;

  constructor(fleet: string, number: number, level: number, zones: Zones<Vehicle>) {
    this.number = number;
    this.level = level;
    this.label = `vehicle ${number} of "${fleet}"`;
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
        : v.drive !== null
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

  /** Whether `v` may be sent elsewhere on its way: driving home to park, with no zones to keep. */
  private turnable(v: Vehicle): boolean {
    return v.activity === "parking" && v.drive !== null && this.spec.zones.length === 0;
  }

  /** Where a vehicle on drive `d` would stop if it braked now: metres along, and braking ticks. */
  private stopping(d: Drive): { at: number; ticks: number } {
    const route = this.spec.routes[d.from]?.[d.to];
    const now = d.profile?.stateAt((this.ctx.now - d.legStart) / 1000) ?? { metres: 0, speed: 0 };
    const b = this.spec.kinematics.deceleration;
    return {
      at: Math.min(route?.metres ?? 0, now.metres + (now.speed * now.speed) / (2 * b)),
      ticks: secondsToTicks(now.speed / b),
    };
  }

  /** Ticks for a turnable vehicle on drive `d` to stop and reach site `to`. */
  private turnTicks(d: Drive, to: number): number {
    const stop = this.stopping(d);
    const t = turnTo(this.spec.routes, d.from, d.to, to, stop.at);
    const k = this.spec.kinematics;
    return (
      stop.ticks + secondsToTicks(new Profile(t.back, k).seconds + new Profile(t.ahead, k).seconds)
    );
  }

  /**
   * `v`, driving home, brakes to a stop and drives to site `to` by `turnTo`: backwards first if
   * it turns round (from rest to rest), then on in one profile.
   */
  private redirect(v: Vehicle, d: Drive, to: number, then: () => void): void {
    const stop = this.stopping(d);
    const route = this.spec.routes[d.from]?.[d.to];
    const turn = turnTo(this.spec.routes, d.from, d.to, to, stop.at);
    if (d.arrival) d.arrival.cancelled = true;
    if (d.walk !== null) this.ctx.cutWalk(d.walk, stop.ticks, stop.at / (route?.metres || 1));
    v.drive = null;
    const k = this.spec.kinematics;
    const sites = this.spec.sites;
    const walk = (profile: Profile, walks: readonly TurnWalk[]) => {
      for (const [i, w] of walks.entries()) {
        const end = walks[i + 1]?.at ?? profile.metres;
        const record = () =>
          this.ctx.walked(
            this.id,
            sites[w.from] as string,
            sites[w.to] as string,
            secondsToTicks(profile.secondsAt(end)) - secondsToTicks(profile.secondsAt(w.at)),
            { fromShare: w.fromShare, toShare: w.toShare },
            v.number,
          );
        if (w.at === 0) record();
        else this.after(secondsToTicks(profile.secondsAt(w.at)), record);
      }
    };
    const ahead = () => {
      const p = new Profile(turn.ahead, k);
      walk(p, turn.aheadWalks);
      this.after(secondsToTicks(p.seconds), () =>
        this.arrive(v, { to, then }, stop.at + turn.metres),
      );
    };
    this.after(stop.ticks, () => {
      if (turn.back.length === 0) {
        ahead();
        return;
      }
      const p = new Profile(turn.back, k);
      walk(p, turn.backWalks);
      this.after(secondsToTicks(p.seconds), ahead);
    });
  }

  /** `v` drives from where it stands to site `to`, then `then`. */
  private go(v: Vehicle, to: number, then: () => void): void {
    if (v.drive !== null) {
      this.redirect(v, v.drive, to, then);
      return;
    }
    const from = v.site;
    const route = this.spec.routes[from]?.[to];
    if (route === undefined)
      throw new TorvelError("internal", `${this.id}: no route ${from}-${to}`);
    if (from === to || route.metres === 0) {
      then();
      return;
    }
    this.driving.add(this.ctx.now, 1);
    v.drive = {
      from,
      to,
      pos: 0,
      next: 0,
      held: [],
      then,
      walk: null,
      legStart: this.ctx.now,
      profile: null,
      arrival: null,
    };
    this.leg(v);
  }

  /**
   * One motion from rest to rest: through every zone ahead that `v` can take now, to its
   * destination or to the edge of the first zone another vehicle holds, where it waits.
   */
  private leg(v: Vehicle): void {
    const d = v.drive;
    if (d === null) return;
    const route = this.spec.routes[d.from]?.[d.to];
    if (route === undefined) return;
    const zones = route.zones;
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
    const arrives = blocked === undefined;
    const stop = blocked === undefined ? route.metres : blocked.at;
    const profile = new Profile(sliceStretches(route.stretches, d.pos, stop), this.spec.kinematics);
    // A zone is freed when the vehicle reaches its end; one ending where the vehicle stops to
    // wait stays held until it moves on.
    const keep: EngineZoneSpan[] = [];
    for (const z of d.held) {
      if (!(z.until < stop || arrives)) {
        keep.push(z);
        continue;
      }
      this.after(secondsToTicks(profile.secondsAt(z.until - d.pos)), () => {
        const next = this.zones.release(z.zone);
        if (next !== null) this.leg(next);
      });
    }
    d.held = keep;
    d.legStart = this.ctx.now;
    d.profile = profile;
    const ticks = secondsToTicks(profile.seconds);
    const sites = this.spec.sites;
    const m = route.metres;
    d.walk = this.ctx.walked(
      this.id,
      sites[d.from] as string,
      sites[d.to] as string,
      ticks,
      { fromShare: d.pos / m, toShare: stop / m },
      v.number,
    );
    d.arrival = this.after(ticks, () => {
      d.pos = stop;
      d.next = reach;
      if (!arrives) {
        this.leg(v);
        return;
      }
      this.arrive(v, d, route.metres);
    });
  }

  private arrive(v: Vehicle, d: Pick<Drive, "to" | "then">, metres: number): void {
    v.drive = null;
    v.site = d.to;
    this.driving.add(this.ctx.now, -1);
    const b = this.spec.battery;
    if (b !== null) v.level = Math.max(0, v.level - metres * b.usePerMetre);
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
