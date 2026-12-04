// Picking tour lengths on parallel aisles with a cross aisle at the front (y = 0) and at the
// back (y = length), starting and ending at the front of the first aisle (x = 0). Models and
// heuristics: Ratliff and Rosenthal (1983), Hall (1993), Rosenkrantz, Stearns and Lewis (1977);
// docs/simulation-semantics.md, "Storage and lifting".

export type Routing = "sShape" | "largestGap" | "nearestNeighbour";

/** The aisles a picker walks: each aisle's x and their common length, metres. */
export interface Aisles {
  readonly x: readonly number[];
  readonly length: number;
}

/** A place to pick at: an aisle (from 0) and metres from its front. */
export interface Stop {
  readonly aisle: number;
  readonly y: number;
}

const DEPOT: Stop = { aisle: 0, y: 0 };

const xOf = (g: Aisles, aisle: number): number => g.x[aisle] ?? 0;

/** Shortest walk between two places: along one aisle, or across by the nearer cross aisle. */
export function aisleDistance(g: Aisles, a: Stop, b: Stop): number {
  if (a.aisle === b.aisle) return Math.abs(a.y - b.y);
  return (
    Math.abs(xOf(g, a.aisle) - xOf(g, b.aisle)) + Math.min(a.y + b.y, 2 * g.length - a.y - b.y)
  );
}

/** Distinct stops in address order (aisle, then distance from the front). */
function distinctStops(stops: readonly Stop[]): Stop[] {
  const sorted = [...stops].sort((p, q) => p.aisle - q.aisle || p.y - q.y);
  return sorted.filter((s, i) => {
    const prev = sorted[i - 1];
    return prev === undefined || prev.aisle !== s.aisle || prev.y !== s.y;
  });
}

/** Each aisle with picks (ascending) and its picks' distances from the front (ascending). */
function byAisle(stops: readonly Stop[]): { aisle: number; ys: number[] }[] {
  const out: { aisle: number; ys: number[] }[] = [];
  for (const s of stops) {
    const last = out[out.length - 1];
    if (last?.aisle === s.aisle) last.ys.push(s.y);
    else out.push({ aisle: s.aisle, ys: [s.y] });
  }
  return out;
}

function sShape(g: Aisles, stops: readonly Stop[]): number {
  const aisles = byAisle(stops);
  const last = aisles[aisles.length - 1];
  if (last === undefined) return 0;
  const m = aisles.length;
  const deepest = last.ys[last.ys.length - 1] ?? 0;
  const inAisles = m % 2 === 0 ? m * g.length : (m - 1) * g.length + 2 * deepest;
  return inAisles + 2 * xOf(g, last.aisle);
}

function largestGap(g: Aisles, stops: readonly Stop[]): number {
  const aisles = byAisle(stops);
  const last = aisles[aisles.length - 1];
  if (last === undefined) return 0;
  const across = 2 * xOf(g, last.aisle);
  if (aisles.length === 1) return 2 * (last.ys[last.ys.length - 1] ?? 0) + across;
  let inAisles = 2 * g.length;
  for (const { ys } of aisles.slice(1, -1)) {
    let gap = Math.max(ys[0] ?? 0, g.length - (ys[ys.length - 1] ?? 0));
    for (let i = 1; i < ys.length; i++) gap = Math.max(gap, (ys[i] ?? 0) - (ys[i - 1] ?? 0));
    inAisles += 2 * (g.length - gap);
  }
  return inAisles + across;
}

function nearestNeighbour(g: Aisles, stops: readonly Stop[]): number {
  const left = [...stops];
  let at = DEPOT;
  let total = 0;
  while (left.length > 0) {
    let best = 0;
    let bestD = aisleDistance(g, at, left[0] as Stop);
    for (let i = 1; i < left.length; i++) {
      const d = aisleDistance(g, at, left[i] as Stop);
      if (d < bestD) {
        best = i;
        bestD = d;
      }
    }
    total += bestD;
    at = left.splice(best, 1)[0] as Stop;
  }
  return total + aisleDistance(g, at, DEPOT);
}

/** Metres walked from the front of the first aisle, past every stop, and back. */
export function tourLength(routing: Routing, g: Aisles, stops: readonly Stop[]): number {
  const distinct = distinctStops(stops);
  switch (routing) {
    case "sShape":
      return sShape(g, distinct);
    case "largestGap":
      return largestGap(g, distinct);
    case "nearestNeighbour":
      return nearestNeighbour(g, distinct);
  }
}
