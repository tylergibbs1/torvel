import { createHash } from "node:crypto";
import { advanceTo, placeTracksAt, TrackLog } from "@torvel/contracts";
import { describe, expect, it } from "vitest";
import {
  Crowd,
  DEFAULT_SOCIAL_FORCE,
  fundamentalDiagram,
  PedScenario,
  type PedScenarioInput,
  PedSimulation,
  weidmannSpeed,
} from "../src/index.ts";

/** A room 8 m × 5 m emptying through a bottleneck b wide and 2.8 m long (Seyfried et al. 2009). */
function bottleneck(b: number, seed = 1): PedScenarioInput {
  const y0 = 2.5 - b / 2;
  const y1 = 2.5 + b / 2;
  return {
    duration: { value: 120, unit: "s" },
    seed,
    walls: [
      [
        [8, 0],
        [0, 0],
        [0, 5],
        [8, 5],
        [8, y1],
        [10.8, y1],
      ],
      [
        [8, 0],
        [8, y0],
        [10.8, y0],
      ],
    ],
    areas: [
      {
        id: "out",
        kind: "exit",
        polygon: [
          [13, 0],
          [15, 0],
          [15, 5],
          [13, 5],
        ],
      },
    ],
    sources: [
      {
        id: "crowd",
        polygon: [
          [0.3, 0.3],
          [5, 0.3],
          [5, 4.7],
          [0.3, 4.7],
        ],
        arrivals: { kind: "batch", count: 60 },
        route: ["out"],
      },
    ],
    counters: [{ id: "door", from: [9.4, 0], to: [9.4, 5] }],
  };
}

/** Specific flow J_s = (N − 1) / (t_last − t_first) / b, as Seyfried et al. (2009) Table 2. */
function specificFlow(b: number, seed = 1): number {
  const r = new PedSimulation(PedScenario.parse(bottleneck(b, seed))).run();
  const t = r.counters[0]?.timesMs ?? [];
  expect(r.counters[0]?.forward).toBe(60);
  expect(r.exited).toBe(60);
  return (t.length - 1) / (((t.at(-1) ?? 0) - (t[0] ?? 0)) / 1000) / b;
}

describe("social force known answers", () => {
  it("single file in a loop settles at the closed-form speed v0 − τ(1 − λ)A·Σ exp((2r − kd)/B)", () => {
    // Equal spacing d, same v0: each walker feels the walkers ahead (weight 1) and behind
    // (weight λ) at distances k·d < cutoff; the steady state balances the driving term.
    const p = DEFAULT_SOCIAL_FORCE;
    const length = 8;
    const n = 10;
    const d = length / n;
    const r = 0.2;
    const v0 = 1.34;
    const crowd = new Crowd(p, { minX: 0, minY: 0, maxX: length, maxY: 1, periodicX: true }, []);
    for (let k = 0; k < n; k++) {
      const s = crowd.add(k, k * d, 0.5, v0, r);
      crowd.ex[s] = 1;
      crowd.speed[s] = v0;
    }
    for (let t = 0; t < 600; t++) crowd.step(0.05);
    let sum = 0;
    for (let k = 1; k * d < p.cutoff; k++) sum += Math.exp((2 * r - k * d) / p.b);
    const expected = v0 - p.tau * (1 - p.lambda) * p.a * sum;
    for (let s = 0; s < n; s++) {
      expect(crowd.vx[s]).toBeCloseTo(expected, 9);
      expect(crowd.vy[s]).toBe(0);
    }
  });

  it("a lone walker crosses 20 m in 20/v0 + τ (the relaxation lag), to the step", () => {
    const scenario = PedScenario.parse({
      duration: { value: 60, unit: "s" },
      areas: [
        {
          id: "end",
          kind: "exit",
          polygon: [
            [21, -1],
            [23, -1],
            [23, 1],
            [21, 1],
          ],
        },
      ],
      sources: [
        {
          id: "one",
          polygon: [
            [0.99, -0.01],
            [1.01, -0.01],
            [1.01, 0.01],
            [0.99, 0.01],
          ],
          arrivals: { kind: "batch", count: 1 },
          route: ["end"],
          speed: { mean: 1.25, sd: 0 },
        },
      ],
    });
    const r = new PedSimulation(scenario).run();
    // x(t) = v0·(t − τ(1 − e^{−t/τ})): the walker trails a constant-speed one by v0·τ.
    const expected = 20 / 1.25 + DEFAULT_SOCIAL_FORCE.tau;
    expect(r.exited).toBe(1);
    expect(Math.abs(r.travelTimeS.mean - expected)).toBeLessThanOrEqual(0.06);
  });
});

describe("validation against published pedestrian data", () => {
  it("speed–density in a corridor stays within 0.2 m/s of Weidmann (1993) for 0.5–3.5 per m²", () => {
    for (const seed of [1, 2]) {
      const points = fundamentalDiagram({
        densities: [0.5, 1, 1.5, 2, 2.5, 3, 3.5],
        seed,
        warmupS: 20,
        measureS: 20,
      });
      for (const p of points) {
        const gap = Math.abs(p.speed - weidmannSpeed(p.density));
        expect(gap, `seed ${seed}, ρ = ${p.density}: ${p.speed}`).toBeLessThanOrEqual(0.2);
      }
      // Flow rises, peaks and falls: the shape of every published diagram.
      const flows = points.map((p) => p.specificFlow);
      const peak = flows.indexOf(Math.max(...flows));
      expect(peak).toBeGreaterThan(0);
      expect(peak).toBeLessThan(flows.length - 1);
    }
  }, 60_000);

  it("bottleneck flow is within 25 % of Seyfried et al. (2009) and grows with width", () => {
    // Measured J_s for 60 walkers: 1.61 (b = 0.8 m) to 1.91 (b = 1.2 m) per metre per second.
    const narrow = specificFlow(0.8);
    const wide = specificFlow(1.2);
    for (const js of [narrow, wide]) {
      expect(js).toBeGreaterThanOrEqual(1.61 * 0.75);
      expect(js).toBeLessThanOrEqual(1.91 * 1.25);
    }
    // Flow J = J_s · b grows with the width (their central finding: linear, not stepwise).
    expect(wide * 1.2).toBeGreaterThan(narrow * 0.8);
  }, 60_000);
});

const counter: PedScenarioInput = {
  duration: { value: 150, unit: "s" },
  areas: [
    {
      id: "desk",
      kind: "service",
      polygon: [
        [9, 3],
        [11, 3],
        [11, 7],
        [9, 7],
      ],
      servers: [[10, 5]],
      queue: { head: [8.5, 5], toward: [0, 5] },
      serviceTime: { kind: "constant", value: 10, unit: "s" },
    },
    {
      id: "door",
      kind: "exit",
      polygon: [
        [18, 0],
        [20, 0],
        [20, 10],
        [18, 10],
      ],
    },
  ],
  sources: [
    {
      id: "visitors",
      polygon: [
        [1, 1],
        [4, 1],
        [4, 9],
        [1, 9],
      ],
      arrivals: { kind: "batch", count: 4 },
      route: ["desk", "door"],
    },
  ],
};

describe("services, determinism and the track log", () => {
  it("a one-server counter serves a batch one at a time, first come first served", () => {
    const r = new PedSimulation(PedScenario.parse(counter)).run();
    const desk = r.services[0];
    expect(desk?.served).toBe(4);
    expect(desk?.maxLine).toBe(4);
    expect(r.exited).toBe(4);
    // The last of four waits for its walk to the line, then three 10 s services, each
    // followed by the next walker stepping from the head of the line to the server.
    expect(desk?.maxWaitS).toBeGreaterThan(30);
    expect(desk?.maxWaitS).toBeLessThan(45);
  });

  it("the same seed gives a bit-identical track log; another seed does not", () => {
    const hash = (seed: number) => {
      const sim = new PedSimulation(PedScenario.parse({ ...bottleneck(1, seed) }), {
        trackSampleMs: 500,
      });
      sim.run();
      return createHash("sha256").update(JSON.stringify(sim.trackLog())).digest("hex");
    };
    expect(hash(7)).toBe(hash(7));
    expect(hash(7)).not.toBe(hash(8));
  });

  it("the track log parses, and a placement depends only on t (seek equals play)", () => {
    const sim = new PedSimulation(PedScenario.parse(bottleneck(1)), { trackSampleMs: 500 });
    advanceTo(sim, 20_000);
    const early = sim.trackLog();
    sim.run();
    const log = TrackLog.parse(sim.trackLog());
    expect(log.complete).toBe(true);
    // Frames already read never change: the log is append-only, so a window read early
    // places agents exactly as the full log does.
    const window = TrackLog.parse(early);
    for (const t of [0, 1250, 9_999, 19_500])
      expect(placeTracksAt(window, t)).toEqual(placeTracksAt(log, t));
    // Interpolation is exact midway between keyframes.
    const a = placeTracksAt(log, 5000)[0];
    const b = placeTracksAt(log, 5500)[0];
    const mid = placeTracksAt(log, 5250)[0];
    expect(mid?.xMm).toBeCloseTo(((a?.xMm ?? 0) + (b?.xMm ?? 0)) / 2, 6);
  });

  it("keyframes fall on whole steps even when the sample interval is not a multiple of the step", () => {
    // 50 ms steps, 1,030 ms asked: frames every 1,050 ms (21 steps), not only at multiples of 1,030 ms.
    const sim = new PedSimulation(PedScenario.parse(bottleneck(1)), { trackSampleMs: 1030 });
    advanceTo(sim, 10_500);
    const log = TrackLog.parse(sim.trackLog());
    expect(log.sampleMs).toBe(1050);
    expect(log.frameMs).toEqual(Array.from({ length: 11 }, (_, i) => i * 1050));
  });

  it("rejects routes that do not end at an exit, and unknown areas, at the boundary", () => {
    const bad = PedScenario.safeParse({
      ...counter,
      sources: [{ ...counter.sources?.[0], route: ["desk"] }],
    });
    expect(bad.success).toBe(false);
    const unknown = PedScenario.safeParse({
      ...counter,
      sources: [{ ...counter.sources?.[0], route: ["nowhere", "door"] }],
    });
    expect(unknown.error?.issues[0]?.message).toBe("no area nowhere");
  });
});
