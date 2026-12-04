import {
  type CompiledSd,
  compileSd,
  runSd,
  SdModel,
  type SdModelInput,
  type SdSeries,
} from "../src/index.ts";

/** Invented reference models; each test states its hand-calculated truth. */

export function compiled(input: SdModelInput, overrides: Record<string, number> = {}): CompiledSd {
  const result = compileSd(SdModel.parse(input), overrides);
  if (!result.ok) throw new Error(JSON.stringify(result.issues));
  return result.compiled;
}

export function series(input: SdModelInput, options: Parameters<typeof runSd>[1] = {}): SdSeries {
  const run = runSd(compiled(input), options);
  if (!run.ok) throw new Error(JSON.stringify(run.issues));
  return run.result;
}

export function issuesOf(input: SdModelInput) {
  const result = compileSd(SdModel.parse(input));
  return result.ok ? [] : result.issues;
}

/** dS/dt = r·S: growth for r > 0, decay for r < 0. */
export function exponential(
  r: number,
  dt: number,
  method: "euler" | "rk4",
  stop = 10,
): SdModelInput {
  return {
    time: { start: 0, stop, dt, units: "day" },
    method,
    stocks: [{ name: "S", initial: 100, inflows: ["change"], units: "widgets" }],
    flows: [{ name: "change", equation: "r * S", units: "widgets/day" }],
    parameters: [{ name: "r", value: r, units: "1/day" }],
  };
}

/** Logistic growth dP/dt = r·P·(1 − P/K) (Sterman 2000, §9.1). */
export function logistic(dt: number): SdModelInput {
  return {
    time: { start: 0, stop: 40, dt, units: "year" },
    method: "rk4",
    stocks: [{ name: "Population", initial: 10, inflows: ["net_growth"], units: "fish" }],
    flows: [
      {
        name: "net_growth",
        equation: "growth_rate * Population * (1 - Population / capacity)",
        units: "fish/year",
      },
    ],
    parameters: [
      { name: "growth_rate", value: 0.3, units: "1/year" },
      { name: "capacity", value: 1000, units: "fish" },
    ],
  };
}

/** SIR (Kermack & McKendrick 1927; Sterman 2000, §9.2): β = 0.3/day, γ = 0.1/day, N = 1000. */
export function sir(dt: number, stop = 200, method: "euler" | "rk4" = "rk4"): SdModelInput {
  return {
    time: { start: 0, stop, dt, units: "day" },
    method,
    stocks: [
      { name: "Susceptible", initial: "N - 10", outflows: ["infection"], units: "people" },
      {
        name: "Infected",
        initial: 10,
        inflows: ["infection"],
        outflows: ["recovery"],
        units: "people",
      },
      { name: "Recovered", initial: 0, inflows: ["recovery"], units: "people" },
    ],
    flows: [
      {
        name: "infection",
        equation: "contact_rate * Susceptible * Infected / N",
        units: "people/day",
      },
      { name: "recovery", equation: "Infected / duration", units: "people/day" },
    ],
    parameters: [
      { name: "N", value: 1000, units: "people" },
      { name: "contact_rate", value: 0.3, units: "1/day" },
      { name: "duration", value: 10, units: "day" },
    ],
  };
}

/** Bass diffusion (Bass 1969; Sterman 2000, §9.3.3): p = 0.03, q = 0.38, m = 10 000. */
export function bass(dt: number): SdModelInput {
  return {
    time: { start: 0, stop: 20, dt, units: "year" },
    method: "rk4",
    stocks: [
      { name: "Potential", initial: "market", outflows: ["adoption"], units: "households" },
      { name: "Adopters", initial: 0, inflows: ["adoption"], units: "households" },
    ],
    flows: [
      {
        name: "adoption",
        equation: "(innovation + imitation * Adopters / market) * Potential",
        units: "households/year",
      },
    ],
    parameters: [
      { name: "market", value: 10_000, units: "households" },
      { name: "innovation", value: 0.03, units: "1/year" },
      { name: "imitation", value: 0.38, units: "1/year" },
    ],
  };
}
