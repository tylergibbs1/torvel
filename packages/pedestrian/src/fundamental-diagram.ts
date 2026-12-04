import { DetMath, normalQuantile, substream } from "@torvel/engine";
import { Crowd, DEFAULT_SOCIAL_FORCE, type SocialForce } from "./crowd.ts";
import { segmentsOf } from "./geometry.ts";

export interface DiagramOptions {
  /** Walkers per m² to measure at. */
  readonly densities: readonly number[];
  /** Corridor width between its walls, m. */
  readonly width?: number;
  /** Loop length, m. */
  readonly length?: number;
  readonly seed?: number;
  readonly stepMs?: number;
  /** Settling time before measuring, s. */
  readonly warmupS?: number;
  readonly measureS?: number;
  readonly forces?: SocialForce;
}

export interface DiagramPoint {
  /** Walkers per m² (exact for the loop: count / area). */
  readonly density: number;
  readonly walkers: number;
  /** Mean speed along the corridor, m/s. */
  readonly speed: number;
  /** Specific flow J_s = density × speed, walkers per metre per second. */
  readonly specificFlow: number;
}

/**
 * Speed and flow against density in a straight corridor closed into a loop (walkers
 * leaving one end re-enter the other), the set-up of the corridor experiments of
 * Zhang et al. (2011): walkers start on a lattice, settle, and their mean speed
 * along the corridor is measured. Free speeds are normal (1.34, 0.26) m/s clipped
 * to ±2 sd (Weidmann 1993).
 */
export function fundamentalDiagram(options: DiagramOptions): DiagramPoint[] {
  const width = options.width ?? 3;
  const length = options.length ?? 30;
  const stepMs = options.stepMs ?? 50;
  const dt = stepMs / 1000;
  const warm = Math.round(((options.warmupS ?? 30) * 1000) / stepMs);
  const measure = Math.round(((options.measureS ?? 30) * 1000) / stepMs);
  const walls = segmentsOf([
    [
      [0, 0],
      [length, 0],
    ],
    [
      [0, width],
      [length, width],
    ],
  ]);
  return options.densities.map((rho) => {
    const rng = substream(options.seed ?? 1, `density-${rho}`, "walkers");
    const crowd = new Crowd(
      options.forces ?? DEFAULT_SOCIAL_FORCE,
      { minX: 0, minY: 0, maxX: length, maxY: width, periodicX: true },
      walls,
    );
    const n = Math.max(1, Math.round(rho * length * width));
    const cols = Math.ceil(Math.sqrt((n * length) / width));
    const rows = Math.ceil(n / cols);
    for (let k = 0; k < n; k++) {
      const z = normalQuantile(rng.nextOpen01());
      const v0 = 1.34 + 0.26 * Math.max(-2, Math.min(2, z));
      const i = k % cols;
      const j = (k - i) / cols;
      const s = crowd.add(
        k,
        ((i + 0.5) * length) / cols,
        ((j + 0.5) * width) / rows,
        v0,
        0.2 + 0.05 * rng.nextOpen01(),
      );
      crowd.ex[s] = 1;
      crowd.speed[s] = v0;
    }
    let sum = 0;
    for (let t = 0; t < warm + measure; t++) {
      crowd.step(dt);
      if (t < warm) continue;
      for (let s = 0; s < crowd.count; s++) sum += crowd.vx[s] as number;
    }
    const density = n / (length * width);
    const speed = sum / (measure * n);
    return { density, walkers: n, speed, specificFlow: density * speed };
  });
}

/**
 * Weidmann's (1993) speed–density relation for walkers in one direction, in
 * Kladek's form: v(ρ) = 1.34·(1 − exp(−1.913·(1/ρ − 1/5.4))) m/s.
 */
export function weidmannSpeed(density: number): number {
  return 1.34 * (1 - DetMath.exp(-1.913 * (1 / density - 1 / 5.4)));
}
