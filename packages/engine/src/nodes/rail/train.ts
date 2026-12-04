import { type ObjectState, TorvelError } from "@torvel/contracts";
import { Phase, type SimContext, type SimEvent } from "../../context.ts";
import type { EngineNodeOfKind } from "../../engine-model.ts";
import type { Entity } from "../../entity.ts";
import { either, type Wait, type Waits, type WaitsFor } from "../../waits-for.ts";
import { FlowNode, holdsNothing } from "../flow-node.ts";
import type { EngineTrainStep } from "./index.ts";
import { Run, toTicks } from "./motion.ts";
import { type DirTrack, flip, trackOf } from "./net.ts";
import { RailTransportNode } from "./transport.ts";
import { type BlockHolder, type BlockWaiter, RailYardNode } from "./yard.ts";

/** Lengths closer than this (a micrometre) are the same place. */
const EPS = 1e-6;

/** A locomotive or a car, with the entities it carries and the Rail Transport each came from. */
interface Vehicle {
  readonly metres: number;
  readonly capacity: number;
  readonly loco: boolean;
  readonly load: { readonly entity: Entity; readonly transport: RailTransportNode }[];
}

/** Vehicles lying along `path` (directed tracks), rear first; the front `front` metres along. */
interface Body {
  path: DirTrack[];
  front: number;
  vehicles: Vehicle[];
}

const lengthOf = (vs: readonly Vehicle[]) => vs.reduce((m, v) => m + v.metres, 0);

/** Cars a train left standing; they hold their blocks until a train couples them. */
export class Cut implements BlockHolder {
  readonly label: string;
  /** The train that left them. */
  readonly object: string;

  /**
   * Standing cars move only when a train couples them, so a train waiting behind them may yet
   * be freed that way: they are never part of a deadlock.
   */
  waitsFor(): Waits {
    return null;
  }

  readonly key: string;
  readonly body: Body;

  constructor(label: string, object: string, key: string, body: Body) {
    this.label = label;
    this.object = object;
    this.key = key;
    this.body = body;
  }
}

type Spec = EngineNodeOfKind<"train">;

interface Trip {
  /** Where the front stops, metres along the path. */
  readonly stop: number;
  readonly couple: Cut | null;
  readonly then: () => void;
}

interface Status {
  /** The path index it waits to be granted, if any. */
  readonly waitingAt: number | null;
  readonly run: { readonly run: Run; readonly from: number; readonly t0: number } | null;
  readonly held: boolean;
  readonly busy: boolean;
}

/**
 * A train (docs/simulation-semantics.md, "Rail"): a locomotive and cars running its itinerary on
 * a yard. Each run is closed form from its speed now to rest at the end of its movement
 * authority, the blocks its route has set; when the interlocking sets another block on the way,
 * the run is worked out again from the speed it has then. It holds every block from the moment
 * its route is set into it until its rear leaves it. Not a place entities enter: they stay in
 * their Rail Transport and ride in its cars.
 */
export class TrainNode extends FlowNode implements BlockWaiter {
  private yardNode: RailYardNode | null = null;
  private transports = new Map<number, RailTransportNode>();
  private body: Body = { path: [], front: 0, vehicles: [] };
  /** Whether the locomotive's cab faces the path's front. */
  private cabAhead = true;
  /** Start of each path track, metres along the path. */
  private starts: number[] = [];
  /** First and last path index held; the index holding the front. */
  private lo = 0;
  private hi = 0;
  private frontAt = 0;
  /** When each held track's switch stands right, ticks. */
  private ready: number[] = [];
  private trip: Trip | null = null;
  private wakes: SimEvent[] = [];
  private step = 0;
  private cuts = 0;
  /** What the train's state is made of; written only through `become`, which reports it. */
  private is: Readonly<Status> = {
    waitingAt: null,
    run: null,
    held: false,
    busy: false,
  };
  private readonly spec: Spec;

  constructor(ctx: SimContext, spec: Spec) {
    super(ctx, spec.id, "train", false);
    this.spec = spec;
  }

  override connectTargets(resolve: (nodeIndex: number) => FlowNode): void {
    const yard = resolve(this.spec.yard);
    if (!(yard instanceof RailYardNode))
      throw new TorvelError("internal", `${this.id}: ${yard.id} is not a rail yard`);
    this.yardNode = yard;
    for (const s of this.spec.itinerary) {
      if (s.kind !== "load" && s.kind !== "unload") continue;
      const t = resolve(s.transport);
      if (!(t instanceof RailTransportNode))
        throw new TorvelError("internal", `${this.id}: ${t.id} is not a Rail Transport`);
      this.transports.set(s.transport, t);
    }
  }

  private get yard(): RailYardNode {
    if (this.yardNode === null) throw new TorvelError("internal", `${this.id} has no yard`);
    return this.yardNode;
  }

  private transport(i: number): RailTransportNode {
    const t = this.transports.get(i);
    if (t === undefined) throw new TorvelError("internal", `${this.id}: no transport ${i}`);
    return t;
  }

  override start(): void {
    const s = this.spec;
    const cars: Vehicle[] = s.cars.map((c) => ({ ...c, loco: false, load: [] }));
    const loco: Vehicle = { metres: s.locoMetres, capacity: 0, loco: true, load: [] };
    const d = s.start.track * 2 + (s.start.atB ? 0 : 1);
    this.body = {
      path: [d],
      front: this.yard.net.metres(d),
      vehicles: [...cars.reverse(), loco],
    };
    this.reindex();
    this.yard.hold(s.start.track, this);
    this.yard.mark(s.start.track, "occupied");
    this.pose();
    this.after(0, () => this.nextStep());
  }

  // ---------------------------------------------------------------- itinerary

  private nextStep(): void {
    const steps = this.spec.itinerary;
    if (this.step >= steps.length) {
      if (!this.spec.repeat || steps.length === 0) return;
      this.step = 0;
    }
    const s = steps[this.step++] as EngineTrainStep;
    const next = () => this.nextStep();
    switch (s.kind) {
      case "move":
        this.travel(s.track, false, next);
        return;
      case "couple":
        this.travel(s.track, true, () => {
          this.coupleUp();
          next();
        });
        return;
      case "load": {
        const t = this.transport(s.transport);
        this.travel(t.spec.loadTrack, false, () => this.loadFrom(t, s.untilFull, next));
        return;
      }
      case "unload": {
        const t = this.transport(s.transport);
        this.travel(t.spec.unloadTrack, false, () => this.unloadTo(t, next));
        return;
      }
      case "wait":
        this.after(s.ticks, next);
        return;
      case "decouple":
        this.decouple(s.cars, s.front);
        next();
        return;
    }
  }

  private loadFrom(t: RailTransportNode, untilFull: boolean, then: () => void): void {
    const car = this.body.vehicles.find((v) => v.load.length < v.capacity);
    if (car === undefined) {
      this.setBusy(false);
      then();
      return;
    }
    const e = t.take();
    if (e === undefined) {
      this.setBusy(false);
      if (untilFull) t.watch(() => this.loadFrom(t, untilFull, then));
      else then();
      return;
    }
    this.setBusy(true);
    this.after(t.loadTicks(), () => {
      car.load.push({ entity: e, transport: t });
      t.loaded(e);
      this.entered++;
      this.adjustOccupancy(1);
      this.pose();
      this.loadFrom(t, untilFull, then);
    });
  }

  private unloadTo(t: RailTransportNode, then: () => void): void {
    for (const v of this.body.vehicles) {
      const at = v.load.findIndex((l) => l.transport === t);
      if (at < 0) continue;
      const { entity } = v.load.splice(at, 1)[0] as Vehicle["load"][number];
      this.exited++;
      this.adjustOccupancy(-1);
      this.pose();
      if (t.lost(entity)) {
        this.unloadTo(t, then);
        return;
      }
      this.setBusy(true);
      this.after(t.unloadTicks(), () => t.unloaded(entity, () => this.unloadTo(t, then)));
      return;
    }
    this.setBusy(false);
    then();
  }

  /**
   * Changes what the state is made of. A grant can arrive in another train's event, so every
   * change is reported here, never left to the event's owner.
   */
  private become(change: Partial<Status>): void {
    this.is = { ...this.is, ...change };
    this.ctx.changed(this);
  }

  private setBusy(busy: boolean): void {
    this.become({ busy });
  }

  // ---------------------------------------------------------------- body geometry

  private metres(i: number): number {
    return this.yard.net.metres(this.body.path[i] as DirTrack);
  }

  private get length(): number {
    return lengthOf(this.body.vehicles);
  }

  private end(i: number): number {
    return (this.starts[i] as number) + this.metres(i);
  }

  /** Recomputes track starts; the body's tracks become the held span. */
  private reindex(): void {
    let at = 0;
    this.starts = this.body.path.map((d) => {
      const s = at;
      at += this.yard.net.metres(d);
      return s;
    });
    this.lo = 0;
    this.hi = this.body.path.length - 1;
    this.frontAt = this.hi;
    this.ready = this.body.path.map(() => 0);
  }

  /** Keeps only the held tracks, so the path starts at the rear's track. */
  private normalize(): void {
    const b = this.body;
    const shift = this.starts[this.lo] as number;
    b.path = b.path.slice(this.lo, this.hi + 1);
    b.front -= shift;
    this.reindex();
  }

  /** Turns the body round: what was the rear leads. */
  private reverse(): void {
    const b = this.body;
    const total = this.end(b.path.length - 1);
    const rear = b.front - this.length;
    b.path = b.path.map(flip).reverse();
    b.front = total - rear;
    b.vehicles.reverse();
    this.cabAhead = !this.cabAhead;
    this.reindex();
  }

  // ---------------------------------------------------------------- trips

  private travel(target: number, couple: boolean, then: () => void): void {
    this.normalize();
    const net = this.yard.net;
    const last = () => this.body.path[this.body.path.length - 1] as DirTrack;
    const ahead = net.route(last(), this.end(this.body.path.length - 1) - this.body.front, target);
    this.reverse();
    const behind = net.route(last(), this.end(this.body.path.length - 1) - this.body.front, target);
    const um = (m: number) => Math.round(m * 1e6);
    const useAhead = ahead !== null && (behind === null || um(ahead.metres) <= um(behind.metres));
    if (useAhead) this.reverse();
    const route = useAhead ? ahead : behind;
    if (route === null)
      throw new TorvelError(
        "invalid_input",
        `Train "${this.id}" has no route to track "${this.yard.trackId(target)}" from where it stands; check the yard's tracks and switches`,
      );
    for (const d of route.tracks) this.body.path.push(d);
    const first = this.hi;
    let at = this.end(first);
    for (let i = first + 1; i < this.body.path.length; i++) {
      this.starts[i] = at;
      at += this.metres(i);
      this.ready[i] = 0;
    }
    let stop = this.end(this.body.path.length - 1);
    let cut: Cut | null = null;
    const met = this.findCut(first);
    if (met !== null && couple) {
      cut = met.cut;
      stop = met.at;
      this.body.path.length = met.index + 1;
    } else if (met !== null && met.at < stop - EPS)
      throw new TorvelError(
        "invalid_input",
        `Train "${this.id}" would run into ${met.cut.label} on its way to track "${this.yard.trackId(target)}"; couple them first, or send it another way`,
      );
    this.trip = { stop, couple: cut, then };
    if (stop - this.body.front <= EPS) {
      this.arrive();
      return;
    }
    this.reserve();
    this.drive();
  }

  /** The first standing cars ahead along the path from index `from`, and where they begin. */
  private findCut(from: number): { cut: Cut; index: number; at: number } | null {
    const net = this.yard.net;
    for (let i = from; i < this.body.path.length; i++) {
      const d = this.body.path[i] as DirTrack;
      for (const h of this.yard.holdersOf(trackOf(d))) {
        if (!(h instanceof Cut)) continue;
        for (const offset of endsOn(h.body, d, (x) => net.metres(x))) {
          const at = (this.starts[i] as number) + offset;
          if (at >= this.body.front - EPS) return { cut: h, index: i, at };
        }
      }
    }
    return null;
  }

  /** Sets the route block by block ahead of the held span, as far as the blocks are free. */
  private reserve(): void {
    const trip = this.trip;
    if (trip === null || this.is.waitingAt !== null) return;
    const shares = (h: BlockHolder) => h === trip.couple;
    for (let i = this.hi + 1; i < this.body.path.length; i++) {
      const track = trackOf(this.body.path[i] as DirTrack);
      if (!this.yard.take(track, this, shares)) {
        this.become({ waitingAt: i });
        this.yard.wait(track, this, shares);
        return;
      }
      this.setRoute(i);
    }
  }

  private setRoute(i: number): void {
    const path = this.body.path;
    const d = path[i] as DirTrack;
    const prev = path[i - 1] as DirTrack;
    const node = this.yard.net.tail(d);
    this.ready[i] = this.ctx.now + this.yard.setSwitch(node, trackOf(prev), trackOf(d));
    this.hi = i;
    this.yard.mark(trackOf(d), "reserved");
  }

  granted(track: number): void {
    const i = this.is.waitingAt;
    if (i === null || trackOf(this.body.path[i] as DirTrack) !== track) return;
    this.become({ waitingAt: null });
    this.setRoute(i);
    this.reserve();
    this.drive();
  }

  /** Where the front is and how fast it goes now. */
  private now(): { pos: number; u: number } {
    const r = this.is.run;
    if (r === null) return { pos: this.body.front, u: 0 };
    const s = (this.ctx.now - r.t0) / 1000;
    if (s >= r.run.seconds) return { pos: r.from + r.run.metres, u: 0 };
    return { pos: r.from + r.run.positionAt(s), u: r.run.speedAt(s) };
  }

  /** Releases the blocks the rear has left and marks those the front has entered, up to `pos`. */
  private passTo(pos: number): void {
    this.body.front = pos;
    while (this.frontAt < this.hi && (this.starts[this.frontAt + 1] as number) <= pos + EPS) {
      this.frontAt++;
      this.yard.mark(trackOf(this.body.path[this.frontAt] as DirTrack), "occupied");
    }
    const rear = pos - this.length;
    while (this.lo < this.frontAt && this.end(this.lo) <= rear + EPS) {
      this.yard.release(trackOf(this.body.path[this.lo] as DirTrack), this);
      this.lo++;
    }
  }

  /** The furthest point the train may run to: the end of the set route whose switches stand. */
  private authority(): number {
    // A front standing exactly at a signal has not passed it: the next track's switch counts.
    let k = this.frontAt;
    while (k > this.lo && (this.starts[k] as number) >= this.body.front - EPS) k--;
    while (k < this.hi && (this.ready[k + 1] as number) <= this.ctx.now) k++;
    return this.end(k);
  }

  /** Works the run out again from the speed it has now. */
  private drive(): void {
    const trip = this.trip;
    if (trip === null) return;
    const { pos, u } = this.now();
    this.passTo(pos);
    for (const w of this.wakes) w.cancelled = true;
    this.wakes = [];
    const target = Math.min(trip.stop, this.authority());
    for (let i = this.lo + 1; i <= this.hi; i++) {
      const at = this.ready[i] as number;
      if (at > this.ctx.now) this.wake(at - this.ctx.now, () => this.drive());
    }
    if (target - pos <= EPS) {
      this.become({ run: null });
      if (trip.stop - pos <= EPS) {
        this.arrive();
        return;
      }
      if (!this.is.held) this.ctx.record("trainHold", this.id, null);
      this.become({ held: true });
      this.pose();
      return;
    }
    if (u === 0) this.ctx.record("trainDepart", this.id, null);
    this.become({ held: false });
    const run = new Run(target - pos, u, this.spec.kinematics);
    this.become({ run: { run, from: pos, t0: this.ctx.now } });
    const crossings: number[] = [];
    for (let i = this.frontAt + 1; i <= this.hi; i++) crossings.push(this.starts[i] as number);
    for (let i = this.lo; i < this.hi; i++) crossings.push(this.end(i) + this.length);
    for (const c of crossings) {
      if (c <= pos + EPS || c > target + EPS) continue;
      this.wake(toTicks(run.secondsAt(c - pos)), () => this.passTo(Math.max(this.now().pos, c)));
    }
    this.wake(toTicks(run.seconds), () => this.drive());
    this.pose();
  }

  private arrive(): void {
    const trip = this.trip;
    if (trip === null) return;
    this.trip = null;
    this.become({ run: null });
    this.passTo(trip.stop);
    this.ctx.record("trainArrive", this.id, null);
    this.pose();
    trip.then();
  }

  // ---------------------------------------------------------------- couple and decouple

  /** Couples the cars the trip ran up to: they join the leading end. */
  private coupleUp(): void {
    const b = this.body;
    const m = b.path.length - 1;
    const d = b.path[m] as DirTrack;
    const cut = this.yard.holdersOf(trackOf(d)).find((h): h is Cut => h instanceof Cut);
    if (cut === undefined) return;
    const c = cut.body;
    if (c.path[0] !== d) turn(c, (x) => this.yard.net.metres(x));
    if (c.path[0] !== d) return;
    const start = this.starts[m] as number;
    b.path.push(...c.path.slice(1));
    b.front = start + c.front;
    b.vehicles.push(...c.vehicles);
    for (const x of c.path) {
      this.yard.hold(trackOf(x), this);
      this.yard.release(trackOf(x), cut);
    }
    const lo = this.lo;
    const shift = this.starts[lo] as number;
    b.path = b.path.slice(lo);
    b.front -= shift;
    this.reindex();
    this.ctx.railMoved({ ...poseOf(cut, this.yard), gone: true });
    this.ctx.record("couple", this.id, null);
    this.pose();
  }

  /** Leaves the `n` cars farthest from the locomotive on one side standing where they are. */
  private decouple(n: number, front: boolean): void {
    this.normalize();
    const b = this.body;
    const loco = b.vehicles.findIndex((v) => v.loco);
    // The cab side is the path's front side when the cab faces ahead.
    const atPathFront = front === this.cabAhead;
    const there = atPathFront ? b.vehicles.length - 1 - loco : loco;
    if (n > there)
      throw new TorvelError(
        "invalid_input",
        `Train "${this.id}" cannot leave ${n} cars from its ${front ? "front" : "rear"}: ${there} stand there`,
      );
    const rear = b.front - this.length;
    const left = atPathFront ? b.vehicles.slice(-n) : b.vehicles.slice(0, n);
    const kept = atPathFront ? b.vehicles.slice(0, -n) : b.vehicles.slice(n);
    const span = lengthOf(left);
    const [a, z] = atPathFront ? [b.front - span, b.front] : [rear, rear + span];
    const [ka, kz] = atPathFront ? [rear, b.front - span] : [rear + span, b.front];
    const cover = (from: number, to: number) =>
      b.path
        .map((_, i) => i)
        .filter((i) => this.end(i) > from + EPS && (this.starts[i] as number) < to - EPS);
    const cutIdx = cover(a, z);
    const keepIdx = cover(ka, kz);
    this.cuts++;
    const first = cutIdx[0] as number;
    const cut = new Cut(
      `cars left by train "${this.id}" on track "${this.yard.trackId(trackOf(b.path[cutIdx[cutIdx.length - 1] as number] as DirTrack))}"`,
      this.id,
      `${this.id}:cut${this.cuts}`,
      {
        path: cutIdx.map((i) => b.path[i] as DirTrack),
        front: z - (this.starts[first] as number),
        vehicles: left,
      },
    );
    for (const i of cutIdx) this.yard.hold(trackOf(b.path[i] as DirTrack), cut);
    for (let i = 0; i < b.path.length; i++)
      if (!keepIdx.includes(i)) this.yard.release(trackOf(b.path[i] as DirTrack), this);
    const k0 = keepIdx[0] as number;
    b.path = keepIdx.map((i) => b.path[i] as DirTrack);
    b.front = kz - (this.starts[k0] as number);
    b.vehicles = kept;
    this.reindex();
    this.ctx.railMoved(poseOf(cut, this.yard));
    this.ctx.record("decouple", this.id, null);
    this.pose();
  }

  // ---------------------------------------------------------------- events and recording

  private after(ticks: number, then: () => void): void {
    this.ctx.schedule(ticks, Phase.Departure, this, then);
  }

  private wake(ticks: number, then: () => void): void {
    this.wakes.push(this.ctx.schedule(Math.max(0, ticks), Phase.Departure, this, then));
  }

  private pose(): void {
    const b = this.body;
    const shift = this.starts[this.lo] as number;
    const r = this.is.run;
    this.ctx.railMoved({
      key: this.id,
      yard: this.yard.id,
      path: b.path.slice(this.lo).map((d) => dirName(this.yard, d)),
      vehicles: b.vehicles.map(vehiclePose),
      front: (r === null ? b.front : r.from) - shift,
      // Phase times are ms after this pose, which may come after the run began.
      phases:
        r === null
          ? []
          : r.run.phases.map((p) => ({
              at: p.at * 1000 - (this.ctx.now - r.t0),
              x: p.x,
              v: p.v,
              a: p.a,
            })),
      gone: false,
    });
  }

  // ---------------------------------------------------------------- wait-for graph

  override get label(): string {
    return `train "${this.id}"`;
  }

  /** The holders of the block it waits for; null while it can still move (or waits for none). */
  waitsFor(): Waits {
    const i = this.is.waitingAt;
    if (i === null) return null;
    const track = trackOf(this.body.path[i] as DirTrack);
    const name = this.yard.trackId(track);
    return either(
      this.yard
        .holdersOf(track)
        .filter((h) => h !== this)
        .map((on): Wait => ({ kind: "track", on, track: name })),
    );
  }

  /**
   * Its events move itself, the trains its released blocks may be granted to, and the Rail
   * Transports it loads from and unloads to.
   */
  override waiters(): readonly WaitsFor[] {
    return [this, ...this.yard.waiting(), ...this.transports.values()];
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
    const seats = this.body.vehicles.reduce((n, v) => n + v.capacity, 0);
    return seats > 0 ? seats : null;
  }

  state(): ObjectState {
    if (this.is.waitingAt !== null || this.is.held) return "blocked";
    return this.is.run !== null || this.is.busy ? "busy" : "idle";
  }
}

const vehiclePose = (v: Vehicle) => ({ metres: v.metres, loco: v.loco, loaded: v.load.length });

const dirName = (yard: RailYardNode, d: DirTrack) =>
  `${yard.trackId(trackOf(d))}${d & 1 ? "<" : ">"}`;

function poseOf(cut: Cut, yard: RailYardNode) {
  return {
    key: cut.key,
    yard: yard.id,
    path: cut.body.path.map((d) => dirName(yard, d)),
    vehicles: cut.body.vehicles.map(vehiclePose),
    front: cut.body.front,
    phases: [],
    gone: false,
  };
}

/** Turns a standing body round in place. */
function turn(b: Body, metres: (d: DirTrack) => number): void {
  const total = b.path.reduce((m, d) => m + metres(d), 0);
  const rear = b.front - lengthOf(b.vehicles);
  b.path = b.path.map(flip).reverse();
  b.front = total - rear;
  b.vehicles.reverse();
}

/**
 * Where the ends of a standing body lie on directed track `d`, metres from the start of `d`,
 * nearest first.
 */
function endsOn(b: Body, d: DirTrack, metres: (d: DirTrack) => number): number[] {
  const out: number[] = [];
  const track = trackOf(d);
  let at = 0;
  const rear = b.front - lengthOf(b.vehicles);
  b.path.forEach((x, i) => {
    const len = metres(x);
    if (trackOf(x) === track) {
      const along = (p: number) => (x === d ? p - at : len - (p - at));
      if (i === 0) out.push(along(rear));
      if (i === b.path.length - 1) out.push(along(b.front));
    }
    at += len;
  });
  return out.sort((p, q) => p - q);
}
