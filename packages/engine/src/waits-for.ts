import { byKind, type KindTable, TorvelError } from "@torvel/contracts";

/**
 * One thing a stuck waiter waits for: `on` moving would free it. Each kind of blocking is a
 * variant, and the wording table below needs an entry for each, so a new kind (rail adds a
 * train waiting for a track block another train holds) does not compile until its message
 * and remedy are written.
 */
export type Wait =
  /** Room in the object that refused its entity. */
  | { readonly kind: "room"; readonly on: WaitsFor }
  /** The vehicle `on` that carries its entity, or any vehicle of the fleet for one not sent yet. */
  | { readonly kind: "vehicle"; readonly on: WaitsFor }
  /** A zone of a fleet's network, which `on` (another vehicle) holds. */
  | { readonly kind: "zone"; readonly on: WaitsFor; readonly zone: string }
  /** Units of a resource pool, which an entity in `on` holds. */
  | { readonly kind: "units"; readonly on: WaitsFor; readonly pool: string };

/**
 * What a waiter waits for when nothing of its own can move it first (no event it scheduled
 * can change that): any one of them moving frees it. Null while it can still move by itself,
 * or when it waits for nothing.
 */
export type Waits = readonly [Wait, ...Wait[]] | null;

/**
 * Anything that can stop for good: every flow object (FlowNode declares `waitsFor` abstract,
 * so a node kind without it does not compile) and every vehicle. Rail joins by making trains
 * implement it and calling `SimContext.stalled` when one stops for a block.
 */
export interface WaitsFor {
  /** How a deadlock message names it: `"q"`, `vehicle 2 of "fleet"`. */
  readonly label: string;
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
  units: (w) => ({
    says: `units of "${w.pool}", held by ${w.on.label}`,
    remedy: "Add units, or release them before the entities holding them wait for room.",
  }),
};

/**
 * The run's wait-for graph. Waiters that may have just stopped for good report it (`stall`);
 * when an instant ends, so no event left at it can move anything, each one is checked: if it
 * and everything it waits for, followed to the end, are all stuck, nothing can ever move them
 * again and the run stops with error `deadlock`, naming a loop of waits.
 */
export class WaitGraph {
  private readonly stalled = new Set<WaitsFor>();

  stall(w: WaitsFor): void {
    this.stalled.add(w);
  }

  /** Called when the clock is about to leave an instant; throws on a deadlock. */
  settle(): void {
    if (this.stalled.size === 0) return;
    const waits = new Map<WaitsFor, Waits>();
    const of = (w: WaitsFor): Waits => {
      if (!waits.has(w)) waits.set(w, w.waitsFor());
      return waits.get(w) ?? null;
    };
    try {
      for (const w of this.stalled) {
        const loop = deadlocked(w, of);
        if (loop !== null) throw deadlock(loop);
      }
    } finally {
      this.stalled.clear();
    }
  }
}

type Step = readonly [WaitsFor, Wait];

/** A loop of stuck waits reached from `start`, or null when `start` can still be freed. */
function deadlocked(start: WaitsFor, of: (w: WaitsFor) => Waits): readonly Step[] | null {
  if (of(start) === null) return null;
  const reached = [start];
  const seen = new Set(reached);
  for (let i = 0; i < reached.length; i++) {
    for (const w of of(reached[i] as WaitsFor) ?? []) {
      if (seen.has(w.on)) continue;
      seen.add(w.on);
      reached.push(w.on);
    }
  }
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
  return path.slice(index.get(at));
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
