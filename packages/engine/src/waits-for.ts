import {
  byKind,
  type KindTable,
  type ObjectId,
  type OpenLoopWarning,
  TorvelError,
} from "@torvel/contracts";

/**
 * One thing a stuck waiter waits for: `on` moving would free it. Each kind of blocking is a
 * variant, and the wording table below needs an entry for each, so a new kind of blocking
 * does not compile until its message and remedy are written.
 */
export type Wait =
  /** Room in the object that refused its entity. */
  | { readonly kind: "room"; readonly on: WaitsFor }
  /** The vehicle `on` that carries its entity, or any vehicle of the fleet for one not sent yet. */
  | { readonly kind: "vehicle"; readonly on: WaitsFor }
  /** A zone of a fleet's network, which `on` (another vehicle) holds. */
  | { readonly kind: "zone"; readonly on: WaitsFor; readonly zone: string }
  /** Units of a resource pool, which an entity in `on` holds. */
  | { readonly kind: "units"; readonly on: WaitsFor; readonly pool: string }
  /** Fluid that `on` (a filler or discharger on the same network) would move by taking its next entity. */
  | { readonly kind: "fluid"; readonly on: WaitsFor }
  /** A track block of a rail yard, which `on` (a train, or cars standing there) holds. */
  | { readonly kind: "track"; readonly on: WaitsFor; readonly track: string };

/**
 * What a waiter waits for when nothing of its own can move it first (no event it scheduled
 * can change that): any one of them moving frees it. Null while it can still move by itself,
 * or when it waits for nothing.
 */
export type Waits = readonly [Wait, ...Wait[]] | null;

/**
 * Anything that can stop for good: every flow object (FlowNode declares `waitsFor` abstract,
 * so a node kind without it does not compile), every vehicle, and standing rail cars.
 */
export interface WaitsFor {
  /** How a deadlock message names it: `"q"`, `vehicle 2 of "fleet"`. */
  readonly label: string;
  /** The flow object it is or belongs to (a vehicle's fleet), for a warning to point at. */
  readonly object: string;
  waitsFor(): Waits;
}

/** Any one of `parts` frees the waiter; free (null) when there is none or any one is free. */
export function either(...parts: readonly (readonly Wait[] | null)[]): Waits {
  const all: Wait[] = [];
  for (const p of parts) {
    if (p === null) return null;
    all.push(...p);
  }
  const [first, ...rest] = all;
  return first === undefined ? null : [first, ...rest];
}

const WORDING: KindTable<Wait, { readonly says: string; readonly remedy: string }> = {
  room: (w) => ({
    says: w.on.label,
    remedy: "Give the loop an exit or more room, or let fewer entities in.",
  }),
  vehicle: (w) => ({
    says: w.on.label,
    remedy: "Add vehicles, or give the loop an exit or more room.",
  }),
  zone: (w) => ({
    says: `zone ${w.zone}, held by ${w.on.label}`,
    remedy: "Make a segment one-way, add a passing place, or turn off zoneControl.",
  }),
  track: (w) => ({
    says: `track "${w.track}", held by ${w.on.label}`,
    remedy:
      "Add a passing loop or a siding, or change the itineraries so trains do not meet head on.",
  }),
  units: (w) => ({
    says: `units of "${w.pool}", held by ${w.on.label}`,
    remedy: "Add units, or release them before the entities holding them wait for room.",
  }),
  fluid: (w) => ({
    says: `fluid moved by ${w.on.label}`,
    remedy: "Give a tank more room, add a supply or a drain, or let fewer entities in.",
  }),
};

/**
 * What an event can change. Every event owner names the waiters its events may move: a flow
 * object itself, a fleet its vehicles too, a calendar its listeners, a pool whoever waits for
 * its units; null when that cannot be told, so any waiter may have moved.
 */
export interface Mover {
  waiters(): readonly WaitsFor[] | null;
}

/**
 * What may still change a stuck loop: a pending event (`moves`), only the coupled model, which
 * may resize the named objects at any time (`resizable`), or nothing (`dead`).
 */
export type Verdict =
  | { readonly kind: "moves" }
  | { readonly kind: "resizable"; readonly objects: readonly [string, ...string[]] }
  | { readonly kind: "dead" };

/** What may still move any of `stuck`, a loop and everything it waits for. */
export type StillMoves = (stuck: ReadonlySet<WaitsFor>) => Verdict;

/** A loop left running because the coupled model may resize part of it. */
export interface OpenLoop {
  /** Each waiter round the loop, from where it was first found. */
  readonly loop: readonly WaitsFor[];
  /** When it was first found blocked. */
  readonly since: number;
  readonly resizable: readonly [string, ...string[]];
}

/**
 * The run's wait-for graph. Reporting is structural: after every event, whatever its owner may
 * have moved is reported (`moved`), as is every object that refused an offer or took an entity
 * (FlowNode's `forward` and `receive`), so no stop goes unchecked. When an instant ends each
 * reported waiter is checked: if it and everything it waits for, followed to the end, are all
 * stuck, and no pending event or outside party (`stillMoves`) may change any of the loop, the
 * run stops with error `deadlock`, naming a loop of waits.
 */
export class WaitGraph {
  private readonly stalled = new Set<WaitsFor>();
  /** Every waiter ever reported: what an event that may move anyone sends back for a check. */
  private readonly known = new Set<WaitsFor>();
  private everyone = false;
  /** Loops left running only for the coupled model, by their members; dropped once one moves. */
  private readonly open = new Map<string, OpenLoop>();

  private readonly stillMoves: StillMoves;

  constructor(stillMoves: StillMoves) {
    this.stillMoves = stillMoves;
  }

  stall(w: WaitsFor): void {
    this.stalled.add(w);
    this.known.add(w);
  }

  /** An event of `owner` ran. */
  moved(owner: Mover): void {
    const waiters = owner.waiters();
    if (waiters === null) this.everyone = true;
    else for (const w of waiters) this.stall(w);
  }

  /** Called when the clock is about to leave instant `now`; throws on a deadlock. */
  settle(now: number): void {
    if (this.stalled.size === 0 && !this.everyone) return;
    const check = this.everyone ? this.known : this.stalled;
    const waits = new Map<WaitsFor, Waits>();
    const of = (w: WaitsFor): Waits => {
      if (!waits.has(w)) waits.set(w, w.waitsFor());
      return waits.get(w) ?? null;
    };
    try {
      for (const w of check) {
        const found = deadlocked(w, of);
        if (found === null) {
          for (const [key, o] of this.open) if (o.loop.includes(w)) this.open.delete(key);
          continue;
        }
        const verdict = this.stillMoves(found.stuck);
        if (verdict.kind === "dead") throw deadlock(found.loop);
        const loop = found.loop.map(([at]) => at);
        const key = loop
          .map((at) => at.label)
          .sort()
          .join("\n");
        if (verdict.kind === "resizable" && !this.open.has(key))
          this.open.set(key, { loop, since: now, resizable: verdict.objects });
      }
    } finally {
      this.stalled.clear();
      this.everyone = false;
    }
  }

  /** The loops left running for the coupled model that are blocked still. */
  openLoops(): readonly OpenLoop[] {
    return [...this.open.values()].filter((o) => {
      const [first] = o.loop;
      return first !== undefined && deadlocked(first, (w) => w.waitsFor()) !== null;
    });
  }
}

type Step = readonly [WaitsFor, Wait];

/**
 * A loop of stuck waits reached from `start`, with everything the loop waits for (`stuck`), or
 * null when `start` can still be freed.
 */
function deadlocked(
  start: WaitsFor,
  of: (w: WaitsFor) => Waits,
): { readonly loop: readonly Step[]; readonly stuck: ReadonlySet<WaitsFor> } | null {
  if (of(start) === null) return null;
  const reached = closure(start, of, () => true);
  // Free: can move by itself, or waits for something free.
  const free = new Set(reached.filter((w) => of(w) === null));
  for (let grew = true; grew; ) {
    grew = false;
    for (const w of reached) {
      if (free.has(w) || !of(w)?.some((x) => free.has(x.on))) continue;
      free.add(w);
      grew = true;
    }
  }
  if (free.has(start)) return null;
  // Everything reached is stuck, so following stuck waits from `start` must come round.
  const path: Step[] = [];
  const index = new Map<WaitsFor, number>();
  let at = start;
  while (!index.has(at)) {
    index.set(at, path.length);
    const next = of(at)?.find((x) => !free.has(x.on));
    if (next === undefined) return null;
    path.push([at, next]);
    at = next.on;
  }
  const loop = path.slice(index.get(at));
  // What the loop depends on, without the waiters queued into it from outside.
  return { loop, stuck: new Set(closure(at, of, (w) => !free.has(w))) };
}

/** `from` and everything its waits lead to through waiters `keep` accepts. */
function closure(
  from: WaitsFor,
  of: (w: WaitsFor) => Waits,
  keep: (w: WaitsFor) => boolean,
): WaitsFor[] {
  const reached = [from];
  const seen = new Set(reached);
  for (let i = 0; i < reached.length; i++) {
    for (const w of of(reached[i] as WaitsFor) ?? []) {
      if (seen.has(w.on) || !keep(w.on)) continue;
      seen.add(w.on);
      reached.push(w.on);
    }
  }
  return reached;
}

function deadlock(loop: readonly Step[]): TorvelError {
  const steps = loop.map(([w, wait]) => `${w.label} waits for ${byKind(WORDING, wait).says}`);
  const remedies = new Set(loop.map(([, wait]) => byKind(WORDING, wait).remedy));
  return new TorvelError(
    "deadlock",
    `Deadlock: ${steps.join("; ")}. Each waits for the next round the loop, so none can move ` +
      `again. ${[...remedies].join(" ")}`,
  );
}

/** A loop the run ended blocked in, as the warning results carry. */
export function openLoopWarning(o: OpenLoop): OpenLoopWarning {
  const round = [...o.loop, ...o.loop.slice(0, 1)].map((w) => w.label).join(" → ");
  const resizable = o.resizable.map((id) => `"${id}"`).join(", ");
  return {
    kind: "openLoop",
    loop: o.loop.map((w) => w.object as ObjectId),
    blockedFromSeconds: o.since / 1000,
    resizable: o.resizable.map((id) => id as ObjectId),
    message:
      `Loop ${round} was blocked from ${clock(o.since)} to the end of the run; it was not ` +
      `stopped as a deadlock because the coupled model can resize ${resizable}.`,
  };
}

/** A run time in the largest unit it fills: `40 s`, `4 min`, `2.5 h`. */
function clock(ms: number): string {
  const s = ms / 1000;
  const [value, unit] = s >= 3600 ? [s / 3600, "h"] : s >= 60 ? [s / 60, "min"] : [s, "s"];
  return `${Number(value.toFixed(2))} ${unit}`;
}
