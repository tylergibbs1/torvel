import { DetMath } from "@torvel/contracts";
import { normalQuantile } from "@torvel/engine";
import type { CoordinateKind, UnitRng } from "./types.ts";

/**
 * CMA-ES (Hansen and Ostermeier 2001) over the unit cube with the default parameters of Hansen's
 * tutorial (arXiv 1604.00772), and the margin of Hamano et al. (2022) for discrete coordinates.
 *
 * - Ranking only: `tell` uses the order of `fitness` (lower is better), never its values, so the
 *   caller may pass ranks or penalised values (feasible points first).
 * - Bounds: a sample outside [0, 1] is reflected back in, and the reflected point is the one the
 *   update learns from (Lamarckian repair).
 * - Discrete coordinates: [0, 1] is cut into `levels` equal cells and `ask` returns the centre
 *   (k + 0.5) / levels of the cell a sample falls in. The update learns from the unsnapped sample.
 *   After every update the margin keeps the chance of sampling each neighbouring cell at least
 *   1 / (d λ): the mean moves inside its cell, or, when the cell is too wide for the current
 *   spread, a per-coordinate scale A_j grows until both neighbours are reachable.
 * - Noise: on its own it does not converge reliably on noisy objectives. Measured on a sphere
 *   (d = 3, optimum 0.4, additive noise sd 0.1, 3000 evaluations, seeds 1..5): the worst
 *   coordinate of the final mean ended 0.105–0.221 from the optimum at the default λ = 7 (σ
 *   collapses early) and 0.065–0.093 at λ = 32. The study search adapts replications per point to
 *   the noise (uncertainty.ts; measured in test/study-cmaes-noisy.test.ts) and picks the winner
 *   among finalists with a ranking-and-selection procedure (kn.ts).
 */
export interface CmaEs {
  /** λ points in [0, 1]^d; discrete coordinates are cell centres. */
  ask(): number[][];
  /** Learns from the points `ask` just returned (same order) and their fitness, lower better. */
  tell(points: readonly (readonly number[])[], fitness: readonly number[]): void;
  readonly generation: number;
  readonly populationSize: number;
  readonly sigma: number;
  /** The distribution mean, the search's current best guess (unsnapped). */
  readonly mean: readonly number[];
}

export interface CmaEsOptions {
  readonly kinds: readonly CoordinateKind[];
  readonly rng: UnitRng;
  readonly populationSize?: number;
  readonly mean?: readonly number[];
  readonly sigma?: number;
}

const pow = (x: number, y: number) => DetMath.exp(y * DetMath.log(x));

export function createCmaEs(opts: CmaEsOptions): CmaEs {
  const n = opts.kinds.length;
  if (n === 0) throw new Error("CMA-ES needs at least one coordinate");
  const lambda = opts.populationSize ?? 4 + Math.floor(3 * DetMath.log(n));
  const mu = Math.floor(lambda / 2);
  const raw = Array.from(
    { length: mu },
    (_, i) => DetMath.log((lambda + 1) / 2) - DetMath.log(i + 1),
  );
  const sumW = raw.reduce((a, b) => a + b, 0);
  const w = raw.map((x) => x / sumW);
  const muEff = 1 / w.reduce((a, b) => a + b * b, 0);
  const cs = (muEff + 2) / (n + muEff + 5);
  const ds = 1 + 2 * Math.max(0, Math.sqrt((muEff - 1) / (n + 1)) - 1) + cs;
  const cc = (4 + muEff / n) / (n + 4 + (2 * muEff) / n);
  const c1 = 2 / ((n + 1.3) * (n + 1.3) + muEff);
  const cmu = Math.min(1 - c1, (2 * (muEff - 2 + 1 / muEff)) / ((n + 2) * (n + 2) + muEff));
  const chiN = Math.sqrt(n) * (1 - 1 / (4 * n) + 1 / (21 * n * n));
  const marginAlpha = 1 / (n * lambda);
  const zMargin = normalQuantile(1 - marginAlpha);

  const m = opts.mean ? [...opts.mean] : new Array<number>(n).fill(0.5);
  let sigma = opts.sigma ?? 0.3;
  const pc = new Array<number>(n).fill(0);
  const ps = new Array<number>(n).fill(0);
  let C = identity(n);
  let B = identity(n);
  let D = new Array<number>(n).fill(1);
  /** Margin scale per coordinate: the sample is m + σ A (B D z). */
  const A = new Array<number>(n).fill(1);
  let generation = 0;
  let lastRaw: number[][] = [];

  const ask = (): number[][] => {
    lastRaw = [];
    const out: number[][] = [];
    for (let k = 0; k < lambda; k++) {
      const z = Array.from({ length: n }, () => normalQuantile(opts.rng.next()));
      const y = matVec(
        B,
        z.map((v, i) => (D[i] as number) * v),
      );
      const x = y.map((v, i) => reflect((m[i] as number) + sigma * (A[i] as number) * v));
      lastRaw.push(x);
      out.push(x.map((v, i) => snap(opts.kinds[i] as CoordinateKind, v)));
    }
    return out;
  };

  const tell = (points: readonly (readonly number[])[], fitness: readonly number[]): void => {
    if (points.length !== lastRaw.length || fitness.length !== points.length) {
      throw new Error("tell needs the points of the last ask, in order, with one fitness each");
    }
    const order = fitness.map((f, i) => ({ f, i })).sort((a, b) => a.f - b.f || a.i - b.i);
    const best = order.slice(0, mu).map((o) => lastRaw[o.i] as number[]);
    const old = [...m];
    for (let j = 0; j < n; j++)
      m[j] = best.reduce((s, x, i) => s + (w[i] as number) * (x[j] as number), 0);
    // Steps in the space before the margin scale A, so C learns the shape, not A.
    const steps = best.map((x) =>
      x.map((v, j) => (v - (old[j] as number)) / (sigma * (A[j] as number))),
    );
    const yw = new Array<number>(n).fill(0);
    steps.forEach((y, i) => {
      for (let j = 0; j < n; j++) yw[j] = (yw[j] as number) + (w[i] as number) * (y[j] as number);
    });
    // C^{-1/2} y_w = B D^{-1} B^T y_w
    const bt = matTVec(B, yw).map((v, i) => v / (D[i] as number));
    const invSqrt = matVec(B, bt);
    const kps = Math.sqrt(cs * (2 - cs) * muEff);
    for (let j = 0; j < n; j++) ps[j] = (1 - cs) * (ps[j] as number) + kps * (invSqrt[j] as number);
    const psNorm = Math.sqrt(ps.reduce((a, b) => a + b * b, 0));
    generation++;
    const hs =
      psNorm / Math.sqrt(1 - pow(1 - cs, 2 * generation)) < (1.4 + 2 / (n + 1)) * chiN ? 1 : 0;
    const kpc = hs * Math.sqrt(cc * (2 - cc) * muEff);
    for (let j = 0; j < n; j++) pc[j] = (1 - cc) * (pc[j] as number) + kpc * (yw[j] as number);
    const next = identity(n).map((row) => row.fill(0));
    const keep = 1 - c1 - cmu + (1 - hs) * c1 * cc * (2 - cc);
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        let rankMu = 0;
        steps.forEach((y, i) => {
          rankMu += (w[i] as number) * (y[r] as number) * (y[c] as number);
        });
        (next[r] as number[])[c] =
          keep * ((C[r] as number[])[c] as number) +
          c1 * (pc[r] as number) * (pc[c] as number) +
          cmu * rankMu;
      }
    }
    C = next;
    sigma *= DetMath.exp((cs / ds) * (psNorm / chiN - 1));
    sigma = Math.min(sigma, 1);
    const eig = jacobiEigen(C);
    B = eig.vectors;
    D = eig.values.map((v) => Math.sqrt(Math.max(v, 1e-20)));
    applyMargin();
  };

  /** Keeps every neighbouring cell of a discrete coordinate within reach (Hamano et al. 2022). */
  const applyMargin = () => {
    for (let j = 0; j < n; j++) {
      const kind = opts.kinds[j] as CoordinateKind;
      if (kind.kind !== "discrete" || kind.levels < 2) continue;
      const L = kind.levels;
      const mj = Math.min(Math.max(m[j] as number, 0), 1);
      const cell = Math.min(L - 1, Math.floor(mj * L));
      const lo = cell / L;
      const hi = (cell + 1) / L;
      const hasLow = cell > 0;
      const hasHigh = cell < L - 1;
      let s = sigma * (A[j] as number) * Math.sqrt((C[j] as number[])[j] as number);
      const reachLow = !hasLow || mj - lo <= zMargin * s;
      const reachHigh = !hasHigh || hi - mj <= zMargin * s;
      if (reachLow && reachHigh) continue;
      // With one neighbour, moving the mean inside its cell always suffices.
      if (hasLow && hasHigh && zMargin * s < (hi - lo) / 2) {
        // The spread cannot reach every neighbour from any mean in the cell: widen A_j.
        const scale = (hi - lo) / 2 / (zMargin * s);
        A[j] = (A[j] as number) * scale;
        s *= scale;
      }
      if (hasLow && hasHigh) m[j] = Math.min(Math.max(mj, hi - zMargin * s), lo + zMargin * s);
      else if (hasLow) m[j] = Math.min(mj, lo + zMargin * s);
      else m[j] = Math.max(mj, hi - zMargin * s);
    }
  };

  return {
    ask,
    tell,
    get generation() {
      return generation;
    },
    populationSize: lambda,
    get sigma() {
      return sigma;
    },
    get mean() {
      return [...m];
    },
  };
}

/** Reflects a value into [0, 1] (period 2), so no sample piles up on a bound. */
function reflect(v: number): number {
  let x = v % 2;
  if (x < 0) x += 2;
  return x > 1 ? 2 - x : x;
}

function snap(kind: CoordinateKind, v: number): number {
  if (kind.kind === "continuous") return v;
  const k = Math.min(kind.levels - 1, Math.floor(v * kind.levels));
  return (k + 0.5) / kind.levels;
}

function identity(n: number): number[][] {
  return Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)),
  );
}

function matVec(M: readonly (readonly number[])[], v: readonly number[]): number[] {
  return M.map((row) => row.reduce((s, x, j) => s + x * (v[j] as number), 0));
}

function matTVec(M: readonly (readonly number[])[], v: readonly number[]): number[] {
  const out = new Array<number>(v.length).fill(0);
  M.forEach((row, i) => {
    row.forEach((x, j) => {
      out[j] = (out[j] as number) + x * (v[i] as number);
    });
  });
  return out;
}

/** Eigenvalues and column eigenvectors of a symmetric matrix by cyclic Jacobi rotations. */
export function jacobiEigen(S: readonly (readonly number[])[]): {
  values: number[];
  vectors: number[][];
} {
  const n = S.length;
  const a = S.map((row, i) => row.map((x, j) => (x + ((S[j] as number[])[i] as number)) / 2));
  const v = identity(n);
  const at = (r: number, c: number) => (a[r] as number[])[c] as number;
  const set = (M: number[][], r: number, c: number, x: number) => {
    (M[r] as number[])[c] = x;
  };
  for (let sweep = 0; sweep < 100; sweep++) {
    let off = 0;
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) off += at(p, q) * at(p, q);
    if (off < 1e-30) break;
    for (let p = 0; p < n; p++) {
      for (let q = p + 1; q < n; q++) {
        const apq = at(p, q);
        if (Math.abs(apq) < 1e-300) continue;
        const theta = (at(q, q) - at(p, p)) / (2 * apq);
        const t = (theta >= 0 ? 1 : -1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        for (let k = 0; k < n; k++) {
          const akp = at(k, p);
          const akq = at(k, q);
          set(a, k, p, c * akp - s * akq);
          set(a, k, q, s * akp + c * akq);
        }
        for (let k = 0; k < n; k++) {
          const apk = at(p, k);
          const aqk = at(q, k);
          set(a, p, k, c * apk - s * aqk);
          set(a, q, k, s * apk + c * aqk);
        }
        for (let k = 0; k < n; k++) {
          const vkp = (v[k] as number[])[p] as number;
          const vkq = (v[k] as number[])[q] as number;
          set(v, k, p, c * vkp - s * vkq);
          set(v, k, q, s * vkp + c * vkq);
        }
      }
    }
  }
  return { values: Array.from({ length: n }, (_, i) => at(i, i)), vectors: v };
}
