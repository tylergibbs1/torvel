import {
  type FluidMetrics,
  type FluidView,
  type ObjectState,
  TorvelError,
} from "@torvel/contracts";
import {
  type EventOwner,
  NOT_RECORDED,
  Phase,
  type SimContext,
  type SimEvent,
} from "../context.ts";
import { evaluate, MISSING } from "../expr/index.ts";
import type { Pcg32 } from "../rng.ts";
import type { Wait, WaitsFor } from "../waits-for.ts";
import {
  type Connection,
  type Shape,
  type SolverPart,
  shapeOf,
  solveRates,
  type TankMode,
} from "./solver.ts";
import type { EngineFluidSpec } from "./spec.ts";

// One fluid network at run time (docs/simulation-semantics.md, "Fluid and bulk"). Between two
// fluid events every rate is constant, so levels are linear in time and the next event is
// computed exactly. Fluid time is kept in milliseconds as doubles; what entities see lands on
// the next whole millisecond. Observing (metrics, views) advances a copy, never the run.

/** Within this of a whole millisecond, a time is that millisecond. */
const SNAP_MS = 1e-6;
/** A net flow this small relative to the flows through a part is taken as balanced. */
const BALANCE = 1e-12;
const MAX_ROUNDS_PER_INSTANT = 1000;
/** A head slug this small, relative to the line, is what rounding left of one that ran out. */
const SLUG_CRUMB = 1e-9;

interface Slug {
  product: string;
  amount: number;
}

interface Stats {
  from: number;
  area: number;
  max: number;
  in: number;
  out: number;
  byProduct: Map<string, number>;
}

/** Everything that changes, so a copy can run ahead for an observer. */
interface Dyn {
  t: number;
  /** Tanks: content. Fillers: filled so far. Dischargers: still to empty. */
  level: number[];
  mode: TankMode[];
  /** Tanks: what they hold; fillers: what they fill; conduits: what leaves them. */
  product: (string | null)[];
  opening: number[];
  slugs: Slug[][];
  active: boolean[];
  /** Fillers: the amount the entity takes. */
  target: number[];
  rates: number[];
  /** The product on each connection (null while nothing defines it). */
  carried: (string | null)[];
  stats: Stats[];
  /** Parts due at `nextTime`, with the level a tank stops at. */
  nextTime: number;
  due: { part: number; stop: number; rising: boolean }[];
}

/** What a filler or discharger is told when its entity is done. */
export interface BulkPort extends WaitsFor {
  fluidDone(): void;
}

export class FluidNetwork implements EventOwner {
  readonly id = "fluid";
  historySlot = NOT_RECORDED;
  private readonly ctx: SimContext;
  private readonly specs: readonly EngineFluidSpec[];
  private readonly shape: Shape;
  private readonly ports: (BulkPort | null)[];
  /** Every filler and discharger, in part order: what a fluid event may move. */
  private stations: readonly BulkPort[] = [];
  /** Part p's connected group: parts joined to it by fluid, whichever way it flows. */
  private readonly group: readonly number[];
  private readonly streams: (Pcg32 | null)[];
  private readonly changed: (p: number) => void;
  private d: Dyn;
  private started = false;
  private pending: SimEvent | null = null;
  private doneQueue: number[] = [];

  /**
   * `specs[i]` is part i; `connections` join parts. `changed(p)` tells history that part p's
   * state may have changed.
   */
  constructor(
    ctx: SimContext,
    specs: readonly EngineFluidSpec[],
    connections: readonly Connection[],
    changed: (p: number) => void,
  ) {
    this.ctx = ctx;
    this.specs = specs;
    this.changed = changed;
    this.shape = shapeOf(specs.length, connections);
    this.group = groupsOf(specs.length, connections);
    this.ports = specs.map(() => null);
    this.streams = specs.map((s) =>
      s.kind === "valve" && s.control.kind === "expression" ? ctx.stream(s.id, "valve") : null,
    );
    this.d = {
      t: 0,
      level: specs.map((s) => (s.kind === "tank" ? s.initial : 0)),
      mode: specs.map((s) =>
        s.kind !== "tank"
          ? "partial"
          : s.initial === 0
            ? "empty"
            : s.initial === s.capacity
              ? "full"
              : "partial",
      ),
      product: specs.map((s) =>
        s.kind === "tank"
          ? s.initial > 0
            ? s.product
            : null
          : s.kind === "pipe"
            ? (s.line?.product ?? null)
            : null,
      ),
      opening: specs.map((s) =>
        s.kind === "valve" && s.control.kind === "fixed" ? s.control.opening : 1,
      ),
      slugs: specs.map((s) =>
        s.kind === "pipe" && s.line !== null
          ? [{ product: s.line.product, amount: s.line.volume }]
          : [],
      ),
      active: specs.map(() => false),
      target: specs.map(() => 0),
      rates: connections.map(() => 0),
      carried: connections.map(() => null),
      stats: specs.map(() => freshStats(0)),
      nextTime: Infinity,
      due: [],
    };
  }

  /** A filler or discharger part `p` hears about its entity through `port`. */
  attach(p: number, port: BulkPort): void {
    this.ports[p] = port;
    this.stations = this.ports.filter((x): x is BulkPort => x !== null);
  }

  /** A fluid event fills and empties entities and changes what every station can move. */
  waiters(): readonly WaitsFor[] {
    return this.stations;
  }

  /**
   * What a station whose entity's fluid has stopped waits for: the other fillers and dischargers
   * on its network, any one of which taking an entity may start the fluid again. Null while its
   * fluid moves (a pending fluid event then counts as what can still move it).
   */
  stalledOn(p: number): readonly Wait[] | null {
    if (this.flowing(p)) return null;
    const out: Wait[] = [];
    this.ports.forEach((port, q) => {
      if (port !== null && q !== p && this.group[q] === this.group[p])
        out.push({ kind: "fluid", on: port });
    });
    return out;
  }

  /** Rates at time 0; idempotent, as every fluid object starts it. */
  start(): void {
    if (this.started) return;
    this.started = true;
    this.resolve(this.d, true);
    this.reschedule();
  }

  /** A filler takes an entity that needs `amount` (base units). */
  beginFill(p: number, amount: number): void {
    this.advance();
    this.d.active[p] = true;
    this.d.level[p] = 0;
    this.d.target[p] = amount;
    this.d.product[p] = null;
    this.settle();
  }

  /** A discharger takes an entity holding `amount` (base units). */
  beginDischarge(p: number, amount: number): void {
    this.advance();
    this.d.active[p] = true;
    this.d.level[p] = amount;
    this.settle();
  }

  /** What a filler filled its last entity with. */
  productOf(p: number): string | null {
    return this.d.product[p] ?? null;
  }

  /** Whether fluid is moving through part `p` now. */
  flowing(p: number): boolean {
    return this.inFlow(this.d, p) > 0 || this.outFlow(this.d, p) > 0;
  }

  state(p: number): ObjectState {
    const s = this.specs[p] as EngineFluidSpec;
    const moving = this.inFlow(this.d, p) > 0 || this.outFlow(this.d, p) > 0;
    if (s.kind === "tank") {
      if (this.d.mode[p] === "full") return "blocked";
      if (this.d.mode[p] === "empty" && !moving) return "starved";
    }
    return moving ? "busy" : "idle";
  }

  resetStats(p: number, t: number): void {
    this.d.stats[p] = freshStats(t);
  }

  metrics(p: number, now: number): FluidMetrics {
    const d = this.peek(now);
    const s = this.specs[p] as EngineFluidSpec;
    const st = d.stats[p] as Stats;
    const level = d.level[p] as number;
    const span = now - st.from;
    const byProduct =
      s.kind === "bulkDrain" || s.kind === "filler"
        ? Object.fromEntries([...st.byProduct].sort())
        : undefined;
    return {
      unit: s.unit,
      amountIn: st.in,
      amountOut: st.out,
      level:
        s.kind === "tank"
          ? { mean: span > 0 ? st.area / span : null, max: Math.max(st.max, level), final: level }
          : null,
      ...(byProduct === undefined ? {} : { byProduct }),
    };
  }

  view(p: number, now: number): FluidView {
    return { unit: (this.specs[p] as EngineFluidSpec).unit, ...this.shown(p, now) };
  }

  private shown(p: number, now: number): Omit<FluidView, "unit"> {
    const d = this.peek(now);
    const s = this.specs[p] as EngineFluidSpec;
    const inRate = this.inFlow(d, p) * 1000;
    const outRate = this.outFlow(d, p) * 1000;
    const product = d.product[p] ?? null;
    switch (s.kind) {
      case "tank":
        return {
          amount: d.level[p] as number,
          capacity: s.capacity,
          rate: inRate - outRate,
          product,
        };
      case "pipe":
      case "valve": {
        const slugs = d.slugs[p] as Slug[];
        const volume = s.kind === "pipe" ? (s.line?.volume ?? 0) : 0;
        return {
          amount: volume,
          capacity: null,
          rate: inRate,
          product,
          ...(volume > 0
            ? {
                slugs: slugs.map((g) => ({
                  product: g.product,
                  share: Math.min(1, g.amount / volume),
                })),
              }
            : {}),
        };
      }
      case "filler":
        return {
          amount: d.active[p] ? (d.target[p] as number) - (d.level[p] as number) : 0,
          capacity: d.active[p] ? (d.target[p] as number) : null,
          rate: inRate,
          product,
        };
      case "discharger":
        return { amount: d.level[p] as number, capacity: null, rate: outRate, product: s.product };
      case "bulkSupply":
      case "blender":
        return { amount: 0, capacity: null, rate: outRate, product: s.product };
      case "bulkDrain":
        return { amount: 0, capacity: null, rate: inRate, product: null };
    }
  }

  // ---------------------------------------------------------------- running

  private onEvent(): void {
    this.pending = null;
    this.advance();
    this.reschedule();
  }

  /** Brings the network to the current tick, then tells fillers and dischargers that are done. */
  private advance(): void {
    this.runTo(this.d, this.ctx.now, true);
    const done = this.doneQueue;
    this.doneQueue = [];
    for (const p of done) this.ports[p]?.fluidDone();
  }

  /** Recompute rates after an outside change and plan the next event. */
  private settle(): void {
    this.resolve(this.d, true);
    this.reschedule();
  }

  private reschedule(): void {
    if (this.pending !== null) this.pending.cancelled = true;
    this.pending = null;
    const next = this.d.nextTime;
    if (!Number.isFinite(next)) return;
    const tick = Math.max(this.ctx.now, Math.ceil(next));
    this.pending = this.ctx.schedule(tick - this.ctx.now, Phase.Departure, this, () =>
      this.onEvent(),
    );
  }

  /** A copy of the state, run ahead to `now` without touching the run. */
  private peek(now: number): Dyn {
    const d = this.d;
    const copy: Dyn = {
      ...d,
      level: [...d.level],
      mode: [...d.mode],
      product: [...d.product],
      opening: [...d.opening],
      slugs: d.slugs.map((l) => l.map((g) => ({ ...g }))),
      active: [...d.active],
      target: [...d.target],
      rates: [...d.rates],
      carried: [...d.carried],
      stats: d.stats.map((s) => ({ ...s, byProduct: new Map(s.byProduct) })),
      due: [...d.due],
    };
    this.runTo(copy, now, false);
    return copy;
  }

  private runTo(d: Dyn, until: number, live: boolean): void {
    let instant = -1;
    let rounds = 0;
    while (d.nextTime <= until) {
      const t = d.nextTime;
      if (t === instant) {
        if (++rounds > MAX_ROUNDS_PER_INSTANT)
          throw new TorvelError(
            "livelock",
            `fluid events keep firing at ${t / 1000} s; check tank thresholds that open and close each other's valves`,
          );
      } else {
        instant = t;
        rounds = 0;
      }
      const due = d.due;
      this.move(d, t);
      this.fire(d, due, live);
      this.resolve(d, live);
    }
    this.move(d, until);
  }

  /** Levels, lines and statistics from `d.t` to `t` at the current rates. */
  private move(d: Dyn, t: number): void {
    const dt = t - d.t;
    if (!(dt > 0)) return;
    this.specs.forEach((s, p) => {
      const inR = this.inFlow(d, p);
      const outR = this.outFlow(d, p);
      const st = d.stats[p] as Stats;
      const from = Math.max(d.t, st.from);
      const overlap = t - from;
      const l0 = d.level[p] as number;
      if (s.kind === "tank") {
        const net = this.net(inR, outR);
        const l1 = net === 0 ? l0 : l0 + net * dt;
        if (overlap > 0) {
          const la = net === 0 ? l0 : l0 + net * (from - d.t);
          st.area += ((la + l1) / 2) * overlap;
          st.max = Math.max(st.max, la, l1);
        }
        d.level[p] = l1;
        if (net !== 0) d.mode[p] = "partial";
      } else if (s.kind === "filler" && d.active[p]) d.level[p] = l0 + inR * dt;
      else if (s.kind === "discharger" && d.active[p]) d.level[p] = l0 - outR * dt;
      else if (s.kind === "pipe" && s.line !== null) this.push(d, p, inR * dt);
      if (overlap > 0) {
        st.in += inR * overlap;
        st.out += outR * overlap;
        if (s.kind === "bulkDrain" || s.kind === "filler")
          for (const c of this.shape.ins[p] ?? []) {
            const r = d.rates[c] as number;
            const product = d.carried[c];
            if (r > 0 && product !== null && product !== undefined)
              st.byProduct.set(product, (st.byProduct.get(product) ?? 0) + r * overlap);
          }
      }
    });
    d.t = t;
  }

  /** Plug flow: `amount` of the incoming product enters a line and as much leaves its far end. */
  private push(d: Dyn, p: number, amount: number): void {
    if (!(amount > 0)) return;
    const slugs = d.slugs[p] as Slug[];
    const incoming = this.inProduct(d, p);
    const tail = slugs[slugs.length - 1];
    if (incoming !== null) {
      if (tail !== undefined && tail.product === incoming) tail.amount += amount;
      else slugs.push({ product: incoming, amount });
    } else if (tail !== undefined) tail.amount += amount;
    let left = amount;
    while (left > 0 && slugs.length > 1) {
      const head = slugs[0] as Slug;
      if (head.amount > left) {
        head.amount -= left;
        left = 0;
      } else {
        left -= head.amount;
        slugs.shift();
      }
    }
    if (left > 0 && slugs.length === 1) (slugs[0] as Slug).amount -= left;
  }

  private fire(d: Dyn, due: Dyn["due"], live: boolean): void {
    // Tank crossings first (object order, then threshold order), then lines, then bulk blocks.
    for (const { part: p, stop, rising } of due) {
      const s = this.specs[p] as EngineFluidSpec;
      if (s.kind !== "tank") continue;
      d.level[p] = stop;
      d.mode[p] = stop === s.capacity ? "full" : stop === 0 ? "empty" : "partial";
      if (stop === 0) d.product[p] = null;
      for (const th of s.thresholds) {
        const hit =
          (th.kind === "high" && rising && th.level === stop) ||
          (th.kind === "low" && !rising && th.level === stop) ||
          (th.kind === "full" && rising && stop === s.capacity) ||
          (th.kind === "empty" && !rising && stop === 0);
        if (!hit) continue;
        if (live) this.ctx.record("threshold", s.id, null);
        for (const a of th.actions) {
          d.opening[a.valve] = a.opening;
          if (live) this.ctx.record("valve", (this.specs[a.valve] as EngineFluidSpec).id, null);
        }
      }
    }
    for (const { part: p } of due) {
      const s = this.specs[p] as EngineFluidSpec;
      // The head slug ran out at this instant; rounding may have left a crumb of it.
      if (s.kind === "pipe" && s.line !== null) {
        const slugs = d.slugs[p] as Slug[];
        const head = slugs[0];
        if (slugs.length > 1 && head !== undefined && head.amount <= SLUG_CRUMB * s.line.volume) {
          slugs.shift();
          (slugs[0] as Slug).amount += head.amount;
        }
      }
    }
    for (const { part: p } of due) {
      const s = this.specs[p] as EngineFluidSpec;
      if (s.kind !== "filler" && s.kind !== "discharger") continue;
      d.level[p] = s.kind === "filler" ? (d.target[p] as number) : 0;
      d.active[p] = false;
      if (live) this.doneQueue.push(p);
    }
  }

  /** New rates, products and next event for the state `d` is in. */
  private resolve(d: Dyn, live: boolean): void {
    if (live) this.evaluateValves(d);
    const parts = this.specs.map((s, p) => this.solverPart(s, d, p));
    d.rates = solveRates(this.shape, parts);
    this.products(d, live);
    this.plan(d);
    if (live) for (let p = 0; p < this.specs.length; p++) this.changed(p);
  }

  /** Object `p` as the rate rule sees it in state `d`. */
  private solverPart(s: EngineFluidSpec, d: Dyn, p: number): SolverPart {
    switch (s.kind) {
      case "bulkSupply":
        return { kind: "supply", limit: s.rate };
      case "bulkDrain":
        return { kind: "drain", limit: s.rate };
      case "tank":
        return { kind: "tank", mode: d.mode[p] as TankMode };
      case "pipe":
        return { kind: "conduit", cap: s.maxRate, priority: s.priority };
      case "valve":
        return {
          kind: "conduit",
          cap: s.maxRate * (d.opening[p] as number),
          priority: s.priority,
        };
      case "blender":
        return {
          kind: "blender",
          limit: s.maxRate,
          inputs: s.recipe.map((r) => this.connectionFrom(r.input, p)),
          shares: s.recipe.map((r) => r.share),
        };
      case "filler":
        return { kind: "filler", limit: d.active[p] ? s.rate : 0 };
      case "discharger":
        return { kind: "discharger", limit: d.active[p] ? s.rate : 0 };
    }
  }

  private evaluateValves(d: Dyn): void {
    this.specs.forEach((s, p) => {
      if (s.kind !== "valve" || s.control.kind !== "expression") return;
      const env = { entity: null, now: this.ctx.now, rng: this.streams[p] as Pcg32 };
      const v = evaluate(s.control.field.expr, env, s.control.field.where);
      if (v === MISSING || typeof v !== "number" || !(v >= 0 && v <= 1))
        throw new TorvelError(
          "expression_failed",
          `${s.control.field.where}: a valve opening must be a number from 0 to 1, got ${v === MISSING ? "a missing value" : String(v)}`,
        );
      d.opening[p] = v;
    });
  }

  private connectionFrom(from: number, to: number): number {
    const c = (this.shape.ins[to] ?? []).find((i) => this.shape.connections[i]?.from === from);
    if (c === undefined) throw new TorvelError("internal", "blender input is not connected");
    return c;
  }

  /** Which product each connection carries; a part that would mix two fails the run. */
  private products(d: Dyn, live: boolean): void {
    for (const p of this.shape.order) {
      const s = this.specs[p] as EngineFluidSpec;
      const incoming = this.inProduct(d, p);
      const flowing = this.flowingProducts(d, p);
      const mixed = (holder: string, held: string, got: string) => {
        if (live)
          throw new TorvelError(
            "fluid_mixed",
            `${holder} "${s.id}" holds ${held} and received ${got} at ${d.t / 1000} s; let it empty first or route ${got} elsewhere`,
          );
      };
      if (s.kind !== "bulkDrain" && s.kind !== "blender" && flowing.length > 1)
        mixed(label(s.kind), flowing[0] as string, flowing[1] as string);
      let out: string | null;
      switch (s.kind) {
        case "bulkSupply":
        case "discharger":
        case "blender":
          out = s.product;
          break;
        case "tank": {
          const held = d.product[p] ?? null;
          if (incoming !== null && flowing.length > 0) {
            if (held !== null && held !== incoming && (d.level[p] as number) > 0)
              mixed("Tank", held, incoming);
            if (held === null || (d.level[p] as number) === 0) d.product[p] = incoming;
          }
          out = d.product[p] ?? null;
          break;
        }
        case "pipe":
        case "valve": {
          const slugs = d.slugs[p] as Slug[];
          out = slugs.length > 0 ? (slugs[0] as Slug).product : (incoming ?? d.product[p] ?? null);
          d.product[p] = out;
          break;
        }
        case "filler": {
          const held = d.product[p] ?? null;
          if (incoming !== null && flowing.length > 0) {
            if (held !== null && held !== incoming && (d.level[p] as number) > 0)
              mixed("Filler", held, incoming);
            d.product[p] = incoming;
          }
          out = null;
          break;
        }
        case "bulkDrain":
          out = null;
          break;
      }
      for (const c of this.shape.outs[p] ?? []) d.carried[c] = out;
    }
  }

  /** The product entering part `p`: the first flowing input's, else the first input's. */
  private inProduct(d: Dyn, p: number): string | null {
    const ins = this.shape.ins[p] ?? [];
    for (const c of ins)
      if ((d.rates[c] as number) > 0 && d.carried[c] != null) return d.carried[c] ?? null;
    return null;
  }

  private flowingProducts(d: Dyn, p: number): string[] {
    const seen: string[] = [];
    for (const c of this.shape.ins[p] ?? []) {
      const product = d.carried[c];
      if ((d.rates[c] as number) > 0 && product != null && !seen.includes(product))
        seen.push(product);
    }
    return seen;
  }

  /** The next fluid event: the earliest tank stop, line boundary or finished entity. */
  private plan(d: Dyn): void {
    let next = Infinity;
    let due: Dyn["due"] = [];
    const consider = (time: number, part: number, stop = 0, rising = false) => {
      const at = Math.max(d.t, snap(time));
      if (at < next) {
        next = at;
        due = [{ part, stop, rising }];
      } else if (at === next) due.push({ part, stop, rising });
    };
    this.specs.forEach((s, p) => {
      const inR = this.inFlow(d, p);
      const outR = this.outFlow(d, p);
      const level = d.level[p] as number;
      switch (s.kind) {
        case "tank": {
          const net = this.net(inR, outR);
          if (net > 0) {
            let stop = s.capacity;
            for (const th of s.thresholds)
              if (th.kind === "high" && th.level > level && th.level < stop) stop = th.level;
            consider(d.t + Math.max(0, (stop - level) / net), p, stop, true);
          } else if (net < 0) {
            let stop = 0;
            for (const th of s.thresholds)
              if (th.kind === "low" && th.level < level && th.level > stop) stop = th.level;
            consider(d.t + Math.max(0, (stop - level) / net), p, stop, false);
          }
          break;
        }
        case "pipe": {
          const slugs = d.slugs[p] as Slug[];
          if (slugs.length > 1 && inR > 0)
            consider(d.t + Math.max(0, (slugs[0] as Slug).amount / inR), p);
          break;
        }
        case "filler":
          if (d.active[p] && inR > 0)
            consider(d.t + Math.max(0, ((d.target[p] as number) - level) / inR), p);
          break;
        case "discharger":
          if (d.active[p] && outR > 0) consider(d.t + Math.max(0, level / outR), p);
          break;
        default:
          break;
      }
    });
    d.nextTime = next;
    d.due = due;
  }

  private net(inR: number, outR: number): number {
    const net = inR - outR;
    return Math.abs(net) <= BALANCE * (inR + outR) ? 0 : net;
  }

  private inFlow(d: Dyn, p: number): number {
    let s = 0;
    for (const c of this.shape.ins[p] ?? []) s += d.rates[c] as number;
    return s;
  }

  private outFlow(d: Dyn, p: number): number {
    let s = 0;
    for (const c of this.shape.outs[p] ?? []) s += d.rates[c] as number;
    return s;
  }
}

function freshStats(from: number): Stats {
  return { from, area: 0, max: -Infinity, in: 0, out: 0, byProduct: new Map() };
}

/** A time within SNAP_MS of a whole millisecond is that millisecond. */
function snap(t: number): number {
  const r = Math.round(t);
  return Math.abs(t - r) <= SNAP_MS ? r : t;
}

const label = (kind: EngineFluidSpec["kind"]): string =>
  kind === "pipe"
    ? "Pipe"
    : kind === "valve"
      ? "Valve"
      : kind === "filler"
        ? "Filler"
        : kind === "tank"
          ? "Tank"
          : "Object";

/** Each part's connected group, named by its lowest part. */
function groupsOf(parts: number, connections: readonly Connection[]): number[] {
  const root = Array.from({ length: parts }, (_, i) => i);
  const find = (i: number): number => {
    let r = i;
    while (root[r] !== r) r = root[r] as number;
    return r;
  };
  for (const c of connections) {
    const a = find(c.from);
    const b = find(c.to);
    if (a !== b) root[Math.max(a, b)] = Math.min(a, b);
  }
  return root.map((_, i) => find(i));
}
