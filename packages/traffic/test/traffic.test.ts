import { createHash } from "node:crypto";
import { placeTracksAt, TrackLog } from "@torvel/contracts";
import { describe, expect, it } from "vitest";
import {
  ballistic,
  type Driver,
  equilibriumGap,
  freeAcceleration,
  idmAcceleration,
  TrafficScenario,
  type TrafficScenarioInput,
  TrafficSimulation,
} from "../src/index.ts";

/** Table I of Treiber, Hennecke and Helbing (2000): v0 = 120 km/h, T = 1.6 s, a = 0.73, b = 1.67, s0 = 2 m. */
const TABLE_I: Driver = { v0: 120 / 3.6, T: 1.6, s0: 2, a: 0.73, b: 1.67 };
const LENGTH = 5;

const run = (input: TrafficScenarioInput, trackSampleMs = 0) => {
  const sim = new TrafficSimulation(TrafficScenario.parse(input), { trackSampleMs });
  return { sim, result: sim.run() };
};

const straight = (id: string, from: number, to: number, extra: object = {}) => ({
  id,
  points: [
    [from, 0],
    [to, 0],
  ] as [number, number][],
  ...extra,
});

describe("Intelligent Driver Model known answers", () => {
  it("free-road acceleration from 0 to 100 km/h matches the closed form, close to the paper's 45 s", () => {
    const out = new Float64Array(2);
    let v = 0;
    let t = 0;
    while (v < 100 / 3.6) {
      ballistic(v, freeAcceleration(TABLE_I, TABLE_I.v0, v), 0.01, out);
      v = out[1] as number;
      t += 0.01;
    }
    // ∫ dv / (a(1 − (v/v0)^4)) = (v0/a)·½(artanh r + arctan r), r = v/v0: 43.2 s, which the
    // paper rounds to "about 45 s" (Treiber, Hennecke and Helbing 2000, section IV).
    const r = 100 / 3.6 / TABLE_I.v0;
    const exact = (TABLE_I.v0 / TABLE_I.a) * 0.5 * (Math.atanh(r) + Math.atan(r));
    expect(Math.abs(t - exact)).toBeLessThan(0.02);
    expect(Math.abs(t - 45) / 45).toBeLessThan(0.05);
  });

  it("a platoon behind a slower leader settles at the equilibrium gap (s0 + vT)/√(1 − (v/v0)^4)", () => {
    const fast = { id: "fast", v0: 30, T: 1.2, s0: 2, a: 1.2, b: 1.5, length: LENGTH };
    const { sim } = run(
      {
        duration: { value: 240, unit: "s" },
        roads: [straight("road", 0, 6000, { speedLimit: 40 })],
        vehicleTypes: [{ id: "lead", v0: 15, length: LENGTH }, fast],
        sources: [
          {
            id: "leader",
            perHour: 3600,
            headway: "regular",
            until: { value: 1, unit: "s" },
            routes: [{ roads: ["road"] }],
            mix: [{ type: "lead", weight: 1 }],
          },
          {
            id: "platoon",
            perHour: 900,
            headway: "regular",
            until: { value: 40, unit: "s" },
            routes: [{ roads: ["road"] }],
            mix: [{ type: "fast", weight: 1 }],
          },
        ],
      },
      1000,
    );
    const log = TrackLog.parse(sim.trackLog());
    const now = placeTracksAt(log, 240_000);
    const before = placeTracksAt(log, 239_000);
    const x = (rows: typeof now, id: number) => (rows.find((r) => r.agent === id)?.xMm ?? 0) / 1000;
    const vLead = x(now, 0) - x(before, 0);
    expect(vLead).toBeGreaterThan(14.9);
    for (let id = 1; id < now.length; id++) {
      const gap = x(now, id - 1) - x(now, id) - LENGTH;
      expect(gap / equilibriumGap(fast, 30, vLead), `vehicle ${id}`).toBeCloseTo(1, 2);
    }
  });

  /**
   * Linear string stability of a car-following model a = f(s, v, Δv), Δv = v − v_lead:
   * stable iff f_v²/2 + f_v·f_Δv − f_s ≥ 0 at the equilibrium (Wilson and Ward 2011;
   * Treiber and Kesting 2013, ch. 15). The paper says Table I is unstable in congested
   * traffic and stable at low density; a platoon shows the same.
   */
  const criterion = (d: Driver, v: number) => {
    const s = equilibriumGap(d, d.v0, v);
    const h = 1e-4;
    const f = (s1: number, v1: number, dv: number) => idmAcceleration(d, d.v0, v1, s1, v1 - dv);
    const fs = (f(s + h, v, 0) - f(s - h, v, 0)) / (2 * h);
    // Changing v at a fixed leader speed changes Δv too; hold Δv at 0 for f_v.
    const fv = (f(s, v + h, 0) - f(s, v - h, 0)) / (2 * h);
    const fdv = (f(s, v, h) - f(s, v, -h)) / (2 * h);
    return (fv * fv) / 2 + fv * fdv - fs;
  };

  /**
   * How the leader's brief braking grows down a platoon: the largest speed drop of
   * follower n over that of follower 10 (the short-wavelength part has died out by then).
   */
  const growth = (d: Driver, v: number, n: number) => {
    const s = equilibriumGap(d, d.v0, v);
    const xs = Array.from({ length: n + 1 }, (_, i) => -i * (s + LENGTH));
    const vs = xs.map(() => v);
    const drop = xs.map(() => 0);
    const out = new Float64Array(2);
    const dt = 0.05;
    for (let k = 0; k < 8000; k++) {
      const t = k * dt;
      const acc = vs.map((vi, i) => {
        if (i === 0) return t >= 1 && t < 2 ? -0.5 : (v - vi) / 2;
        const gap = (xs[i - 1] as number) - (xs[i] as number) - LENGTH;
        return idmAcceleration(d, d.v0, vi, gap, vs[i - 1] as number);
      });
      for (let i = 0; i <= n; i++) {
        ballistic(vs[i] as number, acc[i] as number, dt, out);
        xs[i] = (xs[i] as number) + (out[0] as number);
        vs[i] = out[1] as number;
        drop[i] = Math.max(drop[i] as number, v - (vs[i] as number));
      }
    }
    return (drop[n] as number) / (drop[10] as number);
  };

  it("Table I is string-unstable in congested traffic and stable in free traffic", () => {
    // Congested: 5 m/s at a gap of about 10 m; free: 30 m/s at about 89 m.
    expect(criterion(TABLE_I, 5)).toBeLessThan(0);
    expect(growth(TABLE_I, 5, 60)).toBeGreaterThan(1.5);
    expect(criterion(TABLE_I, 30)).toBeGreaterThan(0);
    expect(growth(TABLE_I, 30, 60)).toBeLessThan(0.5);
  });
});

/** A 300 m approach to a signal, then a 200 m exit; a dummy cross road takes the other phase. */
const signalised = (redS: number, cars: number): TrafficScenarioInput => ({
  duration: { value: redS + 60, unit: "s" },
  roads: [
    straight("approach", 0, 300, { end: { kind: "signal", signal: "lights" } }),
    straight("onward", 310, 510),
    {
      id: "cross",
      points: [
        [305, -100],
        [305, -10],
      ],
    },
  ],
  turns: [{ from: "approach", to: "onward" }],
  // The cross road is green first (red for the approach), then the approach for 60 s.
  signals: [
    {
      id: "lights",
      phases: [
        { roads: ["cross"], green: redS - 4 },
        { roads: ["approach"], green: 60 },
      ],
      amber: 3,
      allRed: 1,
    },
  ],
  sources: [
    {
      id: "arrivals",
      perHour: 1200,
      headway: "regular",
      until: { value: cars * 3, unit: "s" },
      routes: [{ roads: ["approach", "onward"] }],
    },
  ],
  detectors: [{ id: "line", road: "approach", at: 300 }],
});

describe("signals and priority", () => {
  it("a queue discharges at a saturation flow within 10 % of 1,900 vehicles per hour per lane", () => {
    const { result } = run(signalised(100, 20));
    const line = result.detectors[0];
    expect(line?.count).toBe(20);
    const roads = Object.fromEntries(result.roads.map((r) => [r.id, r]));
    expect(roads.approach?.maxQueueVehicles).toBe(20);
    // Nobody crossed on red: the first crossing comes after the green starts at 100 s.
    const t = line?.timesMs ?? [];
    expect(t[0]).toBeGreaterThan(100_000);
    // Saturation headway: the mean gap from the 5th crossing on (start-up lost time excluded).
    const tail = t.slice(4);
    const headway = ((tail.at(-1) ?? 0) - (tail[0] ?? 0)) / (tail.length - 1) / 1000;
    const perHour = 3600 / headway;
    expect(perHour).toBeGreaterThan(1900 * 0.9);
    expect(perHour).toBeLessThan(1900 * 1.1);
  });

  /**
   * A 500 m minor road meets a major road at its end; the major stream has a set
   * headway and is already flowing when the first minor car reaches the line.
   */
  const priority = (headwayS: number, criticalGap: number): TrafficScenarioInput => ({
    duration: { value: 200, unit: "s" },
    roads: [
      straight("major-in", 0, 300),
      straight("major-out", 300, 600),
      {
        id: "minor",
        points: [
          [300, -505],
          [300, -5],
        ],
        end: { kind: "yield", to: ["major-in"], criticalGap },
      },
    ],
    turns: [
      { from: "major-in", to: "major-out" },
      { from: "minor", to: "major-out" },
    ],
    sources: [
      {
        id: "main",
        perHour: 3600 / headwayS,
        headway: "regular",
        until: { value: 100, unit: "s" },
        routes: [{ roads: ["major-in", "major-out"] }],
      },
      {
        id: "side",
        perHour: 360,
        headway: "regular",
        until: { value: 30, unit: "s" },
        routes: [{ roads: ["minor", "major-out"] }],
      },
    ],
    detectors: [{ id: "minor-line", road: "minor", at: 500 }],
  });

  it("a yielding driver waits out a major stream with gaps below the critical gap", () => {
    const { result } = run(priority(4, 5));
    const t = result.detectors[0]?.timesMs ?? [];
    expect(t).toHaveLength(3);
    // The major stream stops entering at 100 s and its last car needs 20 s to the junction.
    expect(t[0]).toBeGreaterThan(115_000);
  });

  it("and enters in gaps longer than the critical gap", () => {
    const { result } = run(priority(14, 5));
    const t = result.detectors[0]?.timesMs ?? [];
    expect(t).toHaveLength(3);
    expect(t.at(-1)).toBeLessThan(100_000);
  });
});

describe("lanes, stops and determinism", () => {
  const overtaking = (lanes: number): TrafficScenarioInput => ({
    duration: { value: 400, unit: "s" },
    roads: [straight("road", 0, 2000, { lanes })],
    vehicleTypes: [
      { id: "slow", v0: 8, length: 12 },
      { id: "car", v0: 15 },
    ],
    sources: [
      {
        id: "truck",
        perHour: 3600,
        headway: "regular",
        until: { value: 1, unit: "s" },
        routes: [{ roads: ["road"] }],
        mix: [{ type: "slow", weight: 1 }],
      },
      {
        id: "cars",
        perHour: 720,
        headway: "regular",
        until: { value: 60, unit: "s" },
        routes: [{ roads: ["road"] }],
      },
    ],
  });

  it("MOBIL lets cars overtake a slow truck on two lanes; on one lane they trail it", () => {
    const one = run(overtaking(1)).result;
    const two = run(overtaking(2)).result;
    expect(one.exited).toBe(two.exited);
    // Trailing the truck at 8 m/s takes about 250 s for 2 km; free cars take about 140 s.
    expect(one.travelTimeS.mean).toBeGreaterThan(200);
    expect(two.travelTimeS.mean).toBeLessThan(160);
  });

  /** Cars every 10 s (or `gapS`) down a 600 m road, stopping at `halt` 300 m along when it exists. */
  const stopping = (
    stop: { kind: "curb" | "lot"; dwellS: number; capacity?: number } | null,
    cars = 2,
    gapS = 10,
  ): TrafficScenarioInput => ({
    duration: { value: 200, unit: "s" },
    roads: [straight("road", 0, 600)],
    sources: [
      {
        id: "cars",
        perHour: 3600 / gapS,
        headway: "regular",
        until: { value: cars * gapS, unit: "s" },
        routes: [{ roads: ["road"], stops: stop ? ["halt"] : [] }],
      },
    ],
    stops: stop
      ? [
          {
            id: "halt",
            road: "road",
            at: 300,
            kind: stop.kind,
            capacity: stop.capacity ?? 1,
            dwell: { kind: "constant", value: stop.dwellS, unit: "s" },
          },
        ]
      : [],
  });

  it("a queue is the unbroken line of standing vehicles back from the stop line", () => {
    // One car waits at a red light; 260 m back another stands at a curb stop. They
    // are not one 280 m queue.
    const { result } = run({
      duration: { value: 80, unit: "s" },
      roads: [
        straight("approach", 0, 300, { end: { kind: "signal", signal: "lights" } }),
        straight("onward", 310, 400),
      ],
      turns: [{ from: "approach", to: "onward" }],
      signals: [{ id: "lights", phases: [{ roads: ["onward"], green: 100 }] }],
      sources: ["through", "stopping"].map((id) => ({
        id,
        perHour: 3600,
        headway: "regular" as const,
        until: { value: 1, unit: "s" as const },
        routes: [{ roads: ["approach", "onward"], stops: id === "stopping" ? ["halt"] : [] }],
      })),
      stops: [
        {
          id: "halt",
          road: "approach",
          at: 40,
          kind: "curb",
          dwell: { kind: "constant", value: 60, unit: "s" },
        },
      ],
    });
    expect(result.stops[0]?.served).toBe(1);
    const approach = result.roads.find((r) => r.id === "approach");
    expect(approach?.maxQueueVehicles).toBe(1);
    expect(approach?.maxQueueM).toBeLessThan(10);
    expect(approach?.spillbackS).toBe(0);
  });

  it("a curb stop holds each vehicle for its dwell; a full lot is passed by", () => {
    const free = run(stopping(null, 2, 60)).result;
    const curb = run(stopping({ kind: "curb", dwellS: 30 }, 2, 60)).result;
    expect(curb.stops[0]?.served).toBe(2);
    // Far enough apart not to meet: 30 s standing plus braking and pulling away.
    expect(curb.travelTimeS.mean - free.travelTimeS.mean).toBeGreaterThan(30);
    expect(curb.travelTimeS.mean - free.travelTimeS.mean).toBeLessThan(45);
    const lot = run(stopping({ kind: "lot", dwellS: 100, capacity: 1 }, 2, 5)).result;
    expect(lot.stops[0]).toMatchObject({ served: 1, maxParked: 1 });
    expect(lot.exited).toBe(2);
  });

  it("conserves vehicles and gives a bit-identical track log for the same seed", () => {
    const busy = (seed: number): TrafficScenarioInput => ({
      ...overtaking(2),
      seed,
      sources: [{ id: "cars", perHour: 1500, routes: [{ roads: ["road"] }] }],
    });
    const hash = (seed: number) => {
      const { sim, result } = run(busy(seed), 500);
      const waiting = result.sources.reduce((n, s) => n + s.waiting, 0);
      expect(result.entered).toBe(result.exited + result.onNetwork);
      expect(waiting).toBe(0);
      return createHash("sha256").update(JSON.stringify(sim.trackLog())).digest("hex");
    };
    expect(hash(3)).toBe(hash(3));
    expect(hash(3)).not.toBe(hash(4));
  });

  it("rejects a route with no turn between its roads, at the boundary", () => {
    const bad = TrafficScenario.safeParse({
      duration: { value: 10, unit: "s" },
      roads: [straight("a", 0, 100), straight("b", 100, 200)],
      sources: [{ id: "s", perHour: 100, routes: [{ roads: ["a", "b"] }] }],
    });
    expect(bad.error?.issues[0]?.message).toBe("no turn from a to b");
  });
});
