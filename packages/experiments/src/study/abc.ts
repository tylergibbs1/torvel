import { DetMath } from "@torvel/contracts";
import { normalQuantile } from "@torvel/engine";
import type { UnitPoint, UnitPrior, UnitRng } from "./types.ts";

export interface Particle {
  readonly point: number[];
  /** Normalised importance weight; the weights of a population sum to 1. */
  readonly weight: number;
  readonly distance: number;
}

export interface AbcGeneration {
  readonly generation: number;
  /** Largest accepted distance: the generation's tolerance. */
  readonly epsilon: number;
  readonly proposals: number;
  readonly accepted: number;
}

export interface AbcOptions {
  readonly prior: UnitPrior;
  readonly dim: number;
  /** Particles kept per generation. */
  readonly particles: number;
  readonly generations: number;
  /** Fraction of each generation's proposals kept. */
  readonly acceptRate: number;
  readonly rng: UnitRng;
  /** Distance of each point's simulated summaries from the observed ones; Infinity if it failed. */
  simulate(points: readonly UnitPoint[]): Promise<readonly number[]>;
}

/** Redraws allowed for a perturbed proposal outside the prior's support before drawing from the prior. */
const MAX_REDRAWS = 1000;

/** Uniform draws used to normalise the prior density over the unit cube. */
const NORMALISING_DRAWS = 4096;

/**
 * Adaptive ABC population Monte Carlo (Lenormand, Jabot and Deffuant 2013), built on ABC-PMC
 * (Beaumont, Cornuet, Marin and Robert 2009; Toni et al. 2009).
 *
 * Generation 0 draws ceil(particles / acceptRate) points from the prior and keeps the
 * `particles` closest. Each later generation draws as many new points by perturbing a weighted
 * particle with a Gaussian kernel whose covariance is twice the population's weighted covariance
 * (Beaumont et al.), redrawing proposals outside the prior's support, and then keeps the
 * `particles` closest of the old population and the new points together. The tolerance (the
 * largest kept distance) therefore never grows. Weights are importance ratios: 1 for prior draws,
 * prior(θ) / Σ_j w̃_j K(θ | θ_j) for perturbed ones, with the prior normalised over the unit cube
 * and K the normalised Gaussian density, so old and new particles are on one scale.
 * `accepted` counts the new points kept, Lenormand's acceptance rate times `proposals`.
 */
export async function abcPmc(
  opts: AbcOptions,
): Promise<{ particles: Particle[]; generations: AbcGeneration[] }> {
  const proposalsPerGeneration = Math.ceil(opts.particles / opts.acceptRate);
  const priorConstant = normalisingConstant(opts.prior, opts.dim, opts.rng);
  const generations: AbcGeneration[] = [];
  /** Unnormalised importance ratios; normalised only in the result. */
  let population: Particle[] = [];
  for (let g = 0; g < opts.generations; g++) {
    const previous = normalise(population);
    const kernel = g === 0 || previous.length < 2 ? null : perturbationKernel(previous, opts.dim);
    const proposals: number[][] = [];
    for (let i = 0; i < proposalsPerGeneration; i++) {
      proposals.push(
        kernel === null ? opts.prior.sample(opts.rng) : propose(previous, kernel, opts),
      );
    }
    const distances = await opts.simulate(proposals);
    const fresh = proposals.map((point, i) => {
      let weight = 1;
      if (kernel !== null) {
        let mix = 0;
        for (const q of previous) mix += q.weight * kernel.density(point, q.point);
        weight = mix > 0 ? opts.prior.density(point) / priorConstant / mix : 0;
      }
      return { point, distance: distances[i] ?? Number.POSITIVE_INFINITY, weight, fresh: true };
    });
    const kept = [...population.map((p) => ({ ...p, fresh: false })), ...fresh]
      .map((p, order) => ({ ...p, order }))
      .filter((p) => Number.isFinite(p.distance))
      .sort((x, y) => x.distance - y.distance || x.order - y.order)
      .slice(0, opts.particles);
    generations.push({
      generation: g,
      epsilon:
        kept.length > 0 ? (kept[kept.length - 1] as Particle).distance : Number.POSITIVE_INFINITY,
      proposals: proposalsPerGeneration,
      accepted: kept.filter((p) => p.fresh).length,
    });
    if (kept.length > 0)
      population = kept.map((p) => ({ point: p.point, distance: p.distance, weight: p.weight }));
  }
  return { particles: normalise(population), generations };
}

function normalise(particles: readonly Particle[]): Particle[] {
  const total = particles.reduce((a, p) => a + p.weight, 0);
  return particles.map((p) => ({
    ...p,
    weight: total > 0 ? p.weight / total : 1 / particles.length,
  }));
}

/** Integral of the density over the unit cube, by uniform Monte Carlo; 1 for a normalised prior. */
function normalisingConstant(prior: UnitPrior, dim: number, rng: UnitRng): number {
  let sum = 0;
  for (let i = 0; i < NORMALISING_DRAWS; i++) {
    sum += prior.density(Array.from({ length: dim }, () => rng.next()));
  }
  return sum > 0 ? sum / NORMALISING_DRAWS : 1;
}

interface Kernel {
  /** Lower-triangular Cholesky factor of the kernel covariance. */
  readonly chol: number[][];
  /** Gaussian density of `x` around `centre`. */
  density(x: UnitPoint, centre: UnitPoint): number;
}

function perturbationKernel(population: readonly Particle[], dim: number): Kernel {
  const mean = new Array<number>(dim).fill(0);
  for (const p of population)
    for (let j = 0; j < dim; j++) mean[j] = (mean[j] as number) + p.weight * (p.point[j] as number);
  const cov = Array.from({ length: dim }, () => new Array<number>(dim).fill(0));
  for (const p of population) {
    for (let a = 0; a < dim; a++) {
      for (let b = 0; b < dim; b++) {
        const row = cov[a] as number[];
        row[b] =
          (row[b] as number) +
          2 *
            p.weight *
            ((p.point[a] as number) - (mean[a] as number)) *
            ((p.point[b] as number) - (mean[b] as number));
      }
    }
  }
  // A collapsed population still needs to move: keep at least a small spread per coordinate.
  for (let a = 0; a < dim; a++) {
    const row = cov[a] as number[];
    row[a] = Math.max(row[a] as number, 1e-8);
  }
  const chol = cholesky(cov);
  // (2π)^(−d/2) |Σ|^(−1/2), with |Σ|^(1/2) the product of the Cholesky diagonal.
  let root = 1;
  for (let i = 0; i < dim; i++) root *= (chol[i] as number[])[i] as number;
  const norm = DetMath.exp((-dim / 2) * DetMath.log(2 * Math.PI)) / root;
  return {
    chol,
    density(x, centre) {
      // Solve L y = x − centre; the density is exp(−|y|² / 2).
      const y = new Array<number>(dim).fill(0);
      for (let i = 0; i < dim; i++) {
        let s = (x[i] as number) - (centre[i] as number);
        for (let j = 0; j < i; j++) s -= ((chol[i] as number[])[j] as number) * (y[j] as number);
        y[i] = s / ((chol[i] as number[])[i] as number);
      }
      return norm * DetMath.exp(-0.5 * y.reduce((a, b) => a + b * b, 0));
    },
  };
}

function propose(population: readonly Particle[], kernel: Kernel, opts: AbcOptions): number[] {
  for (let attempt = 0; attempt < MAX_REDRAWS; attempt++) {
    const u = opts.rng.next();
    let acc = 0;
    let centre = population[population.length - 1] as Particle;
    for (const p of population) {
      acc += p.weight;
      if (u <= acc) {
        centre = p;
        break;
      }
    }
    const z = Array.from({ length: opts.dim }, () => normalQuantile(opts.rng.next()));
    const x = centre.point.map((c, i) => {
      let s = c;
      for (let j = 0; j <= i; j++)
        s += ((kernel.chol[i] as number[])[j] as number) * (z[j] as number);
      return s;
    });
    if (x.every((v) => v >= 0 && v <= 1) && opts.prior.density(x) > 0) return x;
  }
  return opts.prior.sample(opts.rng);
}

function cholesky(S: readonly (readonly number[])[]): number[][] {
  const n = S.length;
  const L = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let s = (S[i] as number[])[j] as number;
      for (let k = 0; k < j; k++)
        s -= ((L[i] as number[])[k] as number) * ((L[j] as number[])[k] as number);
      if (i === j) (L[i] as number[])[j] = Math.sqrt(Math.max(s, 1e-12));
      else (L[i] as number[])[j] = s / ((L[j] as number[])[j] as number);
    }
  }
  return L;
}

export interface PosteriorDimension {
  readonly mean: number;
  readonly sd: number;
  readonly q025: number;
  readonly q500: number;
  readonly q975: number;
  readonly priorSd: number;
}

/** Prior draws used to measure each coordinate's prior spread. */
const PRIOR_DRAWS = 4000;

/** Weighted mean, sd and quantiles of each coordinate of the particles, in unit space. */
export function posteriorSummary(
  particles: readonly Particle[],
  dim: number,
  prior: UnitPrior,
  rng: UnitRng,
): PosteriorDimension[] {
  const draws = Array.from({ length: PRIOR_DRAWS }, () => prior.sample(rng));
  return Array.from({ length: dim }, (_, j) => {
    const xs = particles.map((p) => ({ v: p.point[j] as number, w: p.weight }));
    const mean = xs.reduce((a, x) => a + x.w * x.v, 0);
    const variance = xs.reduce((a, x) => a + x.w * (x.v - mean) * (x.v - mean), 0);
    const sorted = [...xs].sort((a, b) => a.v - b.v);
    const q = (p: number) => {
      let acc = 0;
      for (const x of sorted) {
        acc += x.w;
        if (acc >= p - 1e-12) return x.v;
      }
      return (sorted[sorted.length - 1] as { v: number }).v;
    };
    const pm = draws.reduce((a, d) => a + (d[j] as number), 0) / draws.length;
    const pv =
      draws.reduce((a, d) => a + ((d[j] as number) - pm) * ((d[j] as number) - pm), 0) /
      (draws.length - 1);
    return {
      mean,
      sd: Math.sqrt(variance),
      q025: q(0.025),
      q500: q(0.5),
      q975: q(0.975),
      priorSd: Math.sqrt(pv),
    };
  });
}
