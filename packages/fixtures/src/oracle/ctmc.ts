/**
 * Exact stationary analysis of small continuous-time Markov chains.
 *
 * A chain is described by a start state, a key that identifies equal states,
 * and the transitions out of each state. The states reachable from the start
 * are enumerated, the stationary distribution π (πQ = 0, Σπ = 1) is solved by
 * Grassmann–Taksar–Heyman elimination, which subtracts nothing and so stays
 * accurate when rates differ by many orders of magnitude.
 */

export interface Transition<S> {
  readonly to: S;
  readonly rate: number;
  /** Names this transition so `Stationary.flow` can total its long-run rate. */
  readonly event?: string;
}

export interface Chain<S> {
  readonly start: S;
  readonly key: (state: S) => string;
  readonly transitions: (state: S) => readonly Transition<S>[];
}

export interface Stationary<S> {
  readonly states: readonly S[];
  readonly probabilities: readonly number[];
  /** Long-run average of `f` over time: Σ π(s)·f(s). */
  readonly mean: (f: (state: S) => number) => number;
  /** Long-run rate of transitions named `event`, per time unit. */
  readonly flow: (event: string) => number;
}

/** Above this many states the O(n³) elimination is too slow for a test helper. */
const MAX_STATES = 2_000;

export function solveChain<S>(chain: Chain<S>): Stationary<S> {
  const index = new Map<string, number>();
  const states: S[] = [];
  const edges: { from: number; to: number; rate: number; event: string | undefined }[] = [];
  const visit = (s: S): number => {
    const k = chain.key(s);
    const found = index.get(k);
    if (found !== undefined) return found;
    if (states.length >= MAX_STATES) throw new RangeError(`more than ${MAX_STATES} states`);
    index.set(k, states.length);
    states.push(s);
    return states.length - 1;
  };
  visit(chain.start);
  for (let i = 0; i < states.length; i++) {
    for (const t of chain.transitions(states[i] as S)) {
      if (!(t.rate > 0 && Number.isFinite(t.rate))) {
        throw new RangeError(`rate must be positive and finite, got ${t.rate}`);
      }
      const j = visit(t.to);
      edges.push({ from: i, to: j, rate: t.rate, event: t.event });
    }
  }
  const n = states.length;
  const q = Array.from({ length: n }, () => new Float64Array(n));
  for (const e of edges) {
    const row = q[e.from] as Float64Array;
    if (e.from !== e.to) row[e.to] = (row[e.to] as number) + e.rate;
  }
  const pi = gth(q);
  return {
    states,
    probabilities: pi,
    mean: (f) => states.reduce((sum, s, i) => sum + (pi[i] as number) * f(s), 0),
    flow: (event) =>
      edges.reduce(
        (sum, e) => (e.event === event ? sum + (pi[e.from] as number) * e.rate : sum),
        0,
      ),
  };
}

/** GTH: stationary vector of the irreducible generator with off-diagonal rates `q` (destroyed). */
function gth(q: Float64Array[]): number[] {
  const n = q.length;
  const row = (i: number) => q[i] as Float64Array;
  const exitRate = new Float64Array(n);
  for (let k = n - 1; k > 0; k--) {
    const rk = row(k);
    let s = 0;
    for (let j = 0; j < k; j++) s += rk[j] as number;
    if (s === 0) throw new Error(`chain is not irreducible: state ${k} cannot reach the start`);
    for (let i = 0; i < k; i++) {
      const ri = row(i);
      const f = (ri[k] as number) / s;
      if (f === 0) continue;
      for (let j = 0; j < k; j++) ri[j] = (ri[j] as number) + f * (rk[j] as number);
    }
    exitRate[k] = s;
  }
  const pi = new Array<number>(n).fill(0);
  pi[0] = 1;
  for (let k = 1; k < n; k++) {
    let v = 0;
    for (let i = 0; i < k; i++) v += (pi[i] as number) * (row(i)[k] as number);
    pi[k] = v / (exitRate[k] as number);
  }
  const total = pi.reduce((a, b) => a + b, 0);
  return pi.map((p) => p / total);
}
