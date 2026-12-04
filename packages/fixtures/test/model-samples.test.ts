import { readdirSync, readFileSync } from "node:fs";
import { type AbmModel, type AbmResult, simulateAbm, validateAbm } from "@torvel/abm";
import { canonicalJson } from "@torvel/contracts";
import { prepareHybrid, runHybridModel } from "@torvel/hybrid";
import { planRun } from "@torvel/model";
import { compileSd, runSd, type SdModel } from "@torvel/sd";
import { describe, expect, it } from "vitest";
import { loadModelSample, loadSample, MODEL_SAMPLE_NAMES } from "../src/index.ts";

/** The bundled SD, agent and hybrid samples are also reference fixtures with stated tolerances. */

const sdModel = (name: (typeof MODEL_SAMPLE_NAMES)[number]): SdModel => {
  const s = loadModelSample(name);
  if (s.kind !== "systemDynamics") throw new Error(`${name} is ${s.kind}`);
  return s.model;
};
const abmModel = (name: (typeof MODEL_SAMPLE_NAMES)[number]): AbmModel => {
  const s = loadModelSample(name);
  if (s.kind !== "agentBased") throw new Error(`${name} is ${s.kind}`);
  return s.model;
};
const sd = (model: SdModel) => {
  const compiled = compileSd(model);
  if (!compiled.ok) throw new Error(JSON.stringify(compiled.issues));
  const r = runSd(compiled.compiled, { every: 16 });
  if (!r.ok) throw new Error(JSON.stringify(r.issues));
  return r.result;
};
const meanAndSe = (xs: readonly number[]) => {
  const mean = xs.reduce((s, x) => s + x, 0) / xs.length;
  const sd = Math.sqrt(xs.reduce((s, x) => s + (x - mean) ** 2, 0) / (xs.length - 1));
  return { mean, se: sd / Math.sqrt(xs.length) };
};

describe.each(MODEL_SAMPLE_NAMES)("model sample %s", (name) => {
  it("parses, checks cleanly and is stored in canonical form", () => {
    const sample = loadModelSample(name);
    if (sample.kind === "systemDynamics") expect(compileSd(sample.model).ok).toBe(true);
    if (sample.kind === "agentBased") expect(validateAbm(sample.model)).toEqual([]);
    if (sample.kind === "hybrid") {
      const planned = planRun(loadSample(sample.project).project);
      if (!planned.ok) throw new Error(JSON.stringify(planned.issues));
      const { engineModel, settings } = planned.plan;
      expect(prepareHybrid(sample.model, engineModel, settings.horizon)).toMatchObject({
        ok: true,
      });
    }
    const dir = new URL(`../samples/${name}/`, import.meta.url);
    for (const file of readdirSync(dir)) {
      const text = readFileSync(new URL(file, dir), "utf8");
      expect(text, file).toBe(`${canonicalJson(JSON.parse(text), 2)}\n`);
    }
  });
});

describe("bass-adoption", () => {
  it("follows m·(1 − e^{−(p+q)t}) / (1 + (q/p)·e^{−(p+q)t}) within 1e-6 of m (RK4, dt 1/16)", () => {
    const [p, q, m] = [0.03, 0.38, 10_000];
    const run = sd(sdModel("bass-adoption"));
    run.times.forEach((t, i) => {
      const e = Math.exp(-(p + q) * t);
      const exact = (m * (1 - e)) / (1 + (q / p) * e);
      expect(Math.abs((run.series.Adopters?.[i] as number) - exact) / m).toBeLessThan(1e-6);
    });
  });
});

describe("sir-epidemic and sir-agents", () => {
  // N = 1000, 10 infected, β = 0.3, γ = 0.1 (R0 = 3), contact law S·I/(N − 1).
  // Final size: S∞ = S0·exp(−β·R∞ / (γ·(N − 1))) with S∞ + R∞ = N (Kermack and McKendrick).
  const [N, S0, beta, gamma] = [1000, 990, 0.3, 0.1];
  let rInf = N / 2;
  for (let k = 0; k < 200; k++) rInf = N - S0 * Math.exp((-beta * rInf) / (gamma * (N - 1)));
  const ode = sd(sdModel("sir-epidemic"));

  it("the stock-and-flow model reaches the final-size equation within 0.5 people", () => {
    // About 94 % are infected in the end; at day 160 fewer than 0.5 remain infected.
    expect(rInf / N).toBeCloseTo(0.94, 2);
    expect(Math.abs((ode.final.Recovered as number) - rInf)).toBeLessThan(0.5);
  });

  it("the agents match it in expectation: |mean − ODE| within 3 standard errors + 1 % of N", () => {
    const model = abmModel("sir-agents");
    const finals = Array.from(
      { length: 20 },
      (_, k) => simulateAbm(model, { seed: 100 + k }).final.person?.R as number,
    );
    const { mean, se } = meanAndSe(finals);
    expect(Math.abs(mean - (ode.final.Recovered as number))).toBeLessThan(3 * se + 0.01 * N);
  });

  it("the agents' infected peak is within 10 % of the ODE's on average", () => {
    const model = abmModel("sir-agents");
    const peaks = Array.from({ length: 10 }, (_, k) =>
      Math.max(...(simulateAbm(model, { seed: 200 + k }).counts.person?.I ?? [])),
    );
    const odePeak = Math.max(...(ode.series.Infected ?? []));
    expect(Math.abs(meanAndSe(peaks).mean - odePeak) / odePeak).toBeLessThan(0.1);
  });
});

/** Mean share of like neighbours (Moore, wrapped) over agents with at least one. */
function likeNeighbours(result: AbmResult, side: number): number {
  const agents = result.agents ?? [];
  const at = new Map(agents.map((a) => [`${a.position?.[0]},${a.position?.[1]}`, a]));
  let sum = 0;
  let counted = 0;
  for (const a of agents) {
    const [x, y] = a.position as [number, number];
    let same = 0;
    let all = 0;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        if (dx === 0 && dy === 0) continue;
        const n = at.get(`${(x + dx + side) % side},${(y + dy + side) % side}`);
        if (n === undefined) continue;
        all++;
        if (n.variables.group === a.variables.group) same++;
      }
    }
    if (all > 0) {
      sum += same / all;
      counted++;
    }
  }
  return sum / counted;
}

describe("segregation", () => {
  it("turns a mixed grid segregated with a mild preference, and everyone ends happy", () => {
    // Random placement gives about 50 % like neighbours; Schelling's result is that a mild
    // 30 % preference ends well above 70 %.
    const model = abmModel("segregation");
    const before = simulateAbm(
      { ...model, time: { ...model.time, stop: 1 } },
      { seed: 3, agents: true },
    );
    const after = simulateAbm(model, { seed: 3, agents: true });
    expect(likeNeighbours(before, 30)).toBeLessThan(0.56);
    expect(likeNeighbours(after, 30)).toBeGreaterThan(0.7);
    expect(after.final.resident?.unhappy).toBe(0);
  });
});

describe("demand-line", () => {
  const sample = loadModelSample("demand-line");
  if (sample.kind !== "hybrid") throw new Error("demand-line is a hybrid sample");
  const planned = planRun(loadSample(sample.project).project);
  if (!planned.ok) throw new Error(JSON.stringify(planned.issues));
  const { engineModel, settings } = planned.plan;
  const prepared = prepareHybrid(sample.model, engineModel, settings.horizon);
  if (!prepared.ok) throw new Error(JSON.stringify(prepared.issues));

  it("creates as many orders as the market placed, within Poisson error", () => {
    // Placed integrates the held ordering rate, which is the expected number of driven
    // arrivals given the path; the count differs from it by a martingale of variance
    // Placed, so 4 standard deviations bound every seed here.
    for (const seed of [1, 2, 3, 4, 5]) {
      const r = runHybridModel(prepared.prepared, { seed, horizon: settings.horizon });
      const placed = r.sd?.final.Placed as number;
      expect(Math.abs((r.driven.src_orders as number) - placed)).toBeLessThan(
        4 * Math.sqrt(placed),
      );
      expect(r.process.conservation.balanced).toBe(true);
    }
  });

  it("orders less than the 12 an hour an empty backlog would bring", () => {
    // Two benches pack 12 an hour at most, so at 12 orders an hour the backlog grows and
    // the market cuts back: mean ordering over 48 h stays below 12 an hour.
    const placed = [1, 2, 3].map(
      (seed) =>
        runHybridModel(prepared.prepared, { seed, horizon: settings.horizon }).sd?.final
          .Placed as number,
    );
    expect(meanAndSe(placed).mean / 48).toBeLessThan(12);
  });
});
