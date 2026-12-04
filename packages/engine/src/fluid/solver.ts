import { TorvelError } from "@torvel/contracts";
import { type Claim, share } from "./share.ts";

// The rate rule of docs/simulation-semantics.md, "Fluid and bulk", as a pure function of the
// network's shape and its state at one instant. Every object offers what it can supply and
// takes what it can accept; both are shared by `share`, and the two sides alternate until no
// connection's bound changes.

/** What one object of the network is, as far as rates go. */
export type SolverPart =
  | { readonly kind: "supply"; readonly limit: number }
  | { readonly kind: "drain"; readonly limit: number }
  | { readonly kind: "tank"; readonly mode: TankMode }
  | { readonly kind: "conduit"; readonly cap: number; readonly priority: number }
  /** `shares[k]` is the output share of the input on connection `inputs[k]`. */
  | {
      readonly kind: "blender";
      readonly limit: number;
      readonly inputs: readonly number[];
      readonly shares: readonly number[];
    }
  /** A filler: its rate while it fills an entity, else 0. */
  | { readonly kind: "filler"; readonly limit: number }
  /** A discharger: its rate while it empties an entity, else 0. */
  | { readonly kind: "discharger"; readonly limit: number };

export type TankMode = "empty" | "partial" | "full";

export interface Connection {
  readonly from: number;
  readonly to: number;
}

/** The fixed shape: connections into and out of each part, and an upstream-first order. */
export interface Shape {
  readonly connections: readonly Connection[];
  readonly ins: readonly (readonly number[])[];
  readonly outs: readonly (readonly number[])[];
  /** Parts, upstream first; ties by part index. */
  readonly order: readonly number[];
}

/** Builds the shape; refuses a loop (validation rejects one first). */
export function shapeOf(parts: number, connections: readonly Connection[]): Shape {
  const ins: number[][] = Array.from({ length: parts }, () => []);
  const outs: number[][] = Array.from({ length: parts }, () => []);
  connections.forEach((c, i) => {
    outs[c.from]?.push(i);
    ins[c.to]?.push(i);
  });
  const waiting = ins.map((l) => l.length);
  const order: number[] = [];
  const ready = waiting.flatMap((w, i) => (w === 0 ? [i] : []));
  while (ready.length > 0) {
    ready.sort((a, b) => a - b);
    const p = ready.shift() as number;
    order.push(p);
    for (const c of outs[p] ?? []) {
      const to = (connections[c] as Connection).to;
      waiting[to] = (waiting[to] ?? 0) - 1;
      if (waiting[to] === 0) ready.push(to);
    }
  }
  if (order.length !== parts) throw new TorvelError("internal", "fluid network has a loop");
  return { connections, ins, outs, order };
}

const MAX_ROUNDS = 200;

/** Rates on every connection, base units per millisecond. */
export function solveRates(shape: Shape, parts: readonly SolverPart[]): number[] {
  const n = shape.connections.length;
  const part = (i: number): SolverPart => parts[i] as SolverPart;
  const conduitEnd = (c: number, side: "from" | "to") => {
    const p = part((shape.connections[c] as Connection)[side]);
    return p.kind === "conduit" ? p : null;
  };
  // The most a connection can ever carry: the max rate of its pipe or valve end(s).
  const cap = Array.from({ length: n }, (_, c) =>
    Math.min(conduitEnd(c, "from")?.cap ?? Infinity, conduitEnd(c, "to")?.cap ?? Infinity),
  );
  // When `side`'s part shares among its connections, each one is weighted by the pipe or valve
  // at its other end, or, when that end holds fluid, by the sharing pipe or valve itself.
  const claimOf = (c: number, sharer: "from" | "to", bound: number): Claim => {
    const other = conduitEnd(c, sharer === "from" ? "to" : "from") ?? conduitEnd(c, sharer);
    return { bound, weight: other?.cap ?? 0, priority: other?.priority ?? 0 };
  };

  let demand = [...cap];
  let rate = new Array<number>(n).fill(0);
  for (let round = 0; round < MAX_ROUNDS; round++) {
    // Forward: what each connection carries (`rate`) and could carry with no bound of its own.
    rate = new Array<number>(n).fill(0);
    const potential = new Array<number>(n).fill(0);
    for (const p of shape.order) {
      const outs = shape.outs[p] ?? [];
      if (outs.length === 0) continue;
      const ins = shape.ins[p] ?? [];
      const supply = (flows: readonly number[]) => supplyOf(part(p), ins, flows);
      const claims = outs.map((c) => claimOf(c, "from", demand[c] as number));
      const actual = share(supply(rate), claims);
      outs.forEach((c, k) => {
        rate[c] = actual[k] as number;
      });
      const offered = supply(potential);
      outs.forEach((c, k) => {
        const alone = claims.map((cl, j) => (j === k ? { ...cl, bound: cap[c] as number } : cl));
        potential[c] = share(offered, alone)[k] as number;
      });
    }
    // Backward: what each connection may bring, given what its receiver can take.
    const next = [...cap];
    for (let k = shape.order.length - 1; k >= 0; k--) {
      const p = shape.order[k] as number;
      const ins = shape.ins[p] ?? [];
      if (ins.length === 0) continue;
      const pt = part(p);
      if (pt.kind === "blender") {
        const q = Math.min(
          pt.limit,
          sum(shape.outs[p] ?? [], next),
          ...pt.inputs.map((c, j) => (potential[c] as number) / (pt.shares[j] as number)),
        );
        pt.inputs.forEach((c, j) => {
          next[c] = Math.min(cap[c] as number, q * (pt.shares[j] as number));
        });
        continue;
      }
      const accept = acceptOf(pt, shape.outs[p] ?? [], next);
      if (accept === Infinity) continue;
      const claims = ins.map((c) =>
        claimOf(c, "to", Math.min(cap[c] as number, potential[c] as number)),
      );
      const given = share(accept, claims);
      ins.forEach((c, j) => {
        next[c] = given[j] as number;
      });
    }
    if (next.every((d, c) => d === demand[c])) return rate;
    demand = next;
  }
  throw new TorvelError(
    "internal",
    `fluid rates did not settle in ${MAX_ROUNDS} rounds; please report this model`,
  );
}

const sum = (cs: readonly number[], v: readonly number[]): number => {
  let s = 0;
  for (const c of cs) s += v[c] as number;
  return s;
};

/** What part `p` can send, given what flows into it. */
function supplyOf(p: SolverPart, ins: readonly number[], flows: readonly number[]): number {
  switch (p.kind) {
    case "supply":
    case "discharger":
      return p.limit;
    case "tank":
      return p.mode === "empty" ? sum(ins, flows) : Infinity;
    case "conduit":
      return Math.min(p.cap, sum(ins, flows));
    case "blender": {
      let q = p.limit;
      p.inputs.forEach((c, j) => {
        q = Math.min(q, (flows[c] as number) / (p.shares[j] as number));
      });
      return q;
    }
    case "drain":
    case "filler":
      return 0;
  }
}

/** What part `p` can take, given what its outputs may take. */
function acceptOf(p: SolverPart, outs: readonly number[], bounds: readonly number[]): number {
  switch (p.kind) {
    case "drain":
    case "filler":
      return p.limit;
    case "tank":
      return p.mode === "full" ? sum(outs, bounds) : Infinity;
    case "conduit":
      return Math.min(p.cap, sum(outs, bounds));
    case "supply":
    case "discharger":
    case "blender":
      return 0;
  }
}
