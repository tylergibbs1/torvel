// How one object shares an amount of rate among its connections (docs/simulation-semantics.md,
// "Fluid and bulk"): higher priority first; within a priority, progressive filling in
// proportion to weight, each connection capped by its bound (weighted max-min fairness,
// Bertsekas and Gallager, Data Networks, 2nd ed., 1992, §6.5). Only + − × ÷ and comparisons,
// in a fixed order, so the result is the same double on every runtime.

/** One connection's claim: at most `bound`, shared by `weight` within its `priority`. */
export interface Claim {
  readonly bound: number;
  readonly weight: number;
  readonly priority: number;
}

/**
 * Splits `amount` (may be Infinity) among `claims`; returns each one's share, in claim order.
 * Every bound is finite, so an unlimited amount gives every claim its bound.
 */
export function share(amount: number, claims: readonly Claim[]): number[] {
  const out = claims.map(() => 0);
  let left = amount;
  const priorities = [...new Set(claims.map((c) => c.priority))].sort((a, b) => b - a);
  for (const p of priorities) {
    if (!(left > 0)) break;
    const members: number[] = [];
    claims.forEach((c, i) => {
      if (c.priority === p && c.bound > 0 && c.weight > 0) members.push(i);
    });
    left = fill(left, members, claims, out);
  }
  return out;
}

/** Progressive filling of `left` over `members`; returns what is left over. */
function fill(left: number, members: number[], claims: readonly Claim[], out: number[]): number {
  const claim = (i: number): Claim => claims[i] as Claim;
  let total = 0;
  for (const i of members) total += claim(i).bound;
  if (total <= left) {
    for (const i of members) out[i] = claim(i).bound;
    return left - total;
  }
  // Saturate the claims whose bound is below the common fraction, lowest bound per weight first.
  const order = [...members].sort((a, b) => {
    const ca = claim(a);
    const cb = claim(b);
    const d = ca.bound * cb.weight - cb.bound * ca.weight;
    return d !== 0 ? (d < 0 ? -1 : 1) : a - b;
  });
  let weight = 0;
  for (const i of order) weight += claim(i).weight;
  let k = 0;
  for (; k < order.length; k++) {
    const c = claim(order[k] as number);
    if (c.bound * weight > left * c.weight) break;
    out[order[k] as number] = c.bound;
    left -= c.bound;
    weight -= c.weight;
  }
  for (let j = k; j < order.length; j++) {
    const i = order[j] as number;
    out[i] = (left * claim(i).weight) / weight;
  }
  return 0;
}
