import { planRun } from "@torvel/model";
import { describe, expect, it } from "vitest";
import { ciwDistribution, emitCiw, pyFloat, routingMatrix } from "../src/emit-ciw.ts";
import { emitTorvel } from "../src/emit-torvel.ts";
import { kpisFor } from "../src/kpis.ts";
import { MODELS } from "../src/models.ts";
import { defineModel, EXIT, type ModelSpec, SpecError } from "../src/spec.ts";

const exp = (mean: number) => ({ kind: "exponential", mean }) as const;

const base: ModelSpec = {
  id: "t",
  title: "Test",
  purpose: "test",
  horizon: 100,
  warmup: 10,
  replications: 3,
  stations: [
    { id: "a", name: "A", servers: 2, queueCapacity: "unbounded", service: exp(1) },
    { id: "b", name: "B", servers: 1, queueCapacity: 0, service: { kind: "constant", value: 2 } },
  ],
  classes: [
    {
      id: "job",
      name: "Job",
      interarrival: exp(3),
      entry: "a",
      routes: {
        a: [
          { to: "b", p: 0.25 },
          { to: EXIT, p: 0.75 },
        ],
        b: [{ to: EXIT, p: 1 }],
      },
    },
  ],
};

describe("defineModel", () => {
  it("rejects specs the two simulators would read differently", () => {
    const finiteEntry = {
      ...base,
      stations: [
        { ...(base.stations[0] as ModelSpec["stations"][0]), queueCapacity: 3 },
        base.stations[1],
      ],
    } as ModelSpec;
    const fedEntry = {
      ...finiteEntry,
      classes: [
        {
          ...(base.classes[0] as ModelSpec["classes"][0]),
          routes: {
            a: [{ to: "b", p: 1 }],
            b: [
              { to: "a", p: 0.5 },
              { to: EXIT, p: 0.5 },
            ],
          },
        },
      ],
    } as ModelSpec;
    expect(() => defineModel(fedEntry)).toThrow(/must not also be fed by stations/);
    const halfRanked = {
      ...base,
      stations: [base.stations[0]],
      classes: [
        {
          ...(base.classes[0] as ModelSpec["classes"][0]),
          routes: { a: [{ to: EXIT, p: 1 }] },
          priority: 0,
        },
        {
          ...(base.classes[0] as ModelSpec["classes"][0]),
          id: "other",
          routes: { a: [{ to: EXIT, p: 1 }] },
        },
      ],
    } as ModelSpec;
    expect(() => defineModel(halfRanked)).toThrow(/every class has a priority or none/);
    const rankedFinite = {
      ...base,
      classes: [{ ...(base.classes[0] as ModelSpec["classes"][0]), priority: 0 }],
    } as ModelSpec;
    expect(() => defineModel(rankedFinite)).toThrow(
      /with priorities every queue must be unbounded/,
    );
    const badSum = {
      ...base,
      classes: [
        { ...(base.classes[0] as ModelSpec["classes"][0]), routes: { a: [{ to: EXIT, p: 0.9 }] } },
      ],
    };
    expect(() => defineModel(badSum)).toThrow(SpecError);
    const shiftFinite = {
      ...base,
      stations: [
        base.stations[0],
        { ...(base.stations[1] as ModelSpec["stations"][0]), shift: { cycle: 10, onUntil: 5 } },
      ],
    } as ModelSpec;
    expect(() => defineModel(shiftFinite)).toThrow(/shift must have an unbounded queue/);
  });

  it("drops arrivals at a finite entry queue and ranks priority classes in every queue", () => {
    const lossy = emitTorvel(
      defineModel({
        ...base,
        stations: [
          { ...(base.stations[0] as ModelSpec["stations"][0]), queueCapacity: 3 },
          base.stations[1],
        ],
      } as ModelSpec),
    );
    const q = lossy.model.objects.find((o) => o.id === "q_a");
    expect(q?.kind === "queue" && [q.capacity, q.whenFull]).toEqual([
      { kind: "finite", value: 3 },
      "drop",
    ]);
    expect(
      kpisFor(
        defineModel({
          ...base,
          stations: [
            { ...(base.stations[0] as ModelSpec["stations"][0]), queueCapacity: 3 },
            base.stations[1],
          ],
        } as ModelSpec),
      ).map((k) => k.id),
    ).toContain("dropped");

    const ranked = emitTorvel(
      defineModel({
        ...base,
        stations: [base.stations[0]],
        classes: [
          {
            ...(base.classes[0] as ModelSpec["classes"][0]),
            routes: { a: [{ to: EXIT, p: 1 }] },
            priority: 1,
          },
        ],
      } as ModelSpec),
    );
    const rq = ranked.model.objects.find((o) => o.id === "q_a");
    expect(rq?.kind === "queue" && rq.discipline).toEqual({
      kind: "priority",
      attribute: "priority",
      order: "lowestFirst",
    });
    expect(ranked.model.entityTypes[0]?.attributes.priority).toEqual({
      type: "number",
      default: 1,
    });
  });

  it("accepts every shipped model", () => {
    expect(MODELS.length).toBeGreaterThanOrEqual(5);
  });
});

describe("emitTorvel", () => {
  const project = emitTorvel(defineModel(base));

  it("maps stations to Queue -> Processor and routing to a probability Router", () => {
    const kinds = Object.fromEntries(project.model.objects.map((o) => [o.id, o.kind]));
    expect(kinds).toEqual({
      src_job: "source",
      q_a: "queue",
      p_a: "processor",
      r_a: "router",
      p_b: "processor", // queue capacity 0: no Queue object
      exit: "sink",
    });
    const router = project.model.objects.find((o) => o.id === "r_a");
    expect(router?.kind === "router" && router.rule).toEqual({
      kind: "probability",
      branches: [
        { to: "p_b", weight: 0.25 },
        { to: "exit", weight: 0.75 },
      ],
    });
    const p = project.model.objects.find((o) => o.id === "p_b");
    expect(p?.kind === "processor" && p.processTime).toEqual({
      kind: "constant",
      value: 2,
      unit: "min",
    });
    expect(project.runSettings.horizon).toEqual({ value: 100, unit: "min" });
    expect(project.runSettings.warmup).toEqual({ value: 10, unit: "min" });
  });

  it.each(MODELS.map((m) => [m.id, m] as const))("%s compiles without errors", (_id, model) => {
    const planned = planRun(emitTorvel(model));
    expect(planned.ok ? [] : planned.issues).toEqual([]);
    expect(planned.ok && planned.plan.warnings).toEqual([]);
  });

  it("splits by class with a byAttribute router when classes route differently", () => {
    const twoclass = MODELS.find((m) => m.id === "twoclass");
    if (twoclass === undefined) throw new Error("twoclass model missing");
    const p = emitTorvel(twoclass);
    const r = p.model.objects.find((o) => o.id === "r_m");
    expect(r?.kind === "router" && r.rule).toEqual({
      kind: "byAttribute",
      attribute: "cls",
      cases: [{ equals: "a", to: "q_x" }],
      default: "q_y",
    });
  });
});

describe("emitCiw", () => {
  const model = defineModel(base);

  it("writes exact float literals", () => {
    expect(pyFloat(2)).toBe("2.0");
    expect(pyFloat(1 / 3)).toBe("0.3333333333333333");
    expect(pyFloat(1e-7)).toBe("1e-7");
  });

  it("maps every distribution to its Ciw class", () => {
    expect(ciwDistribution(exp(4))).toBe("ciw.dists.Exponential(rate=1.0 / 4.0)");
    expect(ciwDistribution({ kind: "triangular", min: 1, mode: 2, max: 3 })).toBe(
      "ciw.dists.Triangular(lower=1.0, mode=2.0, upper=3.0)",
    );
    expect(ciwDistribution({ kind: "empirical", values: [1, 2], probs: [0.5, 0.5] })).toBe(
      "ciw.dists.Pmf(values=[1.0, 2.0], probs=[0.5, 0.5])",
    );
  });

  it("gives Ciw the log-space lognormal and the per-phase Erlang rate", () => {
    const sigma = 0.5;
    const mean = Math.exp(1 + (sigma * sigma) / 2);
    const sd = mean * Math.sqrt(Math.expm1(sigma * sigma));
    const text = ciwDistribution({ kind: "lognormal", mean, sd });
    const [, mu = "", s = ""] = /Lognormal\(mean=([^,]+), sd=([^)]+)\)/.exec(text) ?? [];
    expect(Number(mu)).toBeCloseTo(1, 12);
    expect(Number(s)).toBeCloseTo(sigma, 12);
    expect(ciwDistribution({ kind: "erlang", k: 3, mean: 2 })).toBe(
      "ciw.dists.Erlang(rate=3.0 / 2.0, num_phases=3)",
    );
  });

  it.each([
    { kind: "lognormal", mean: 1, sd: 0 },
    { kind: "erlang", k: 0, mean: 1 },
    { kind: "erlang", k: 1.5, mean: 1 },
  ] as const)("rejects %j", (service) => {
    const station = base.stations[0];
    if (station === undefined) throw new Error("base changed");
    expect(() =>
      defineModel({ ...base, stations: [{ ...station, service }, ...base.stations.slice(1)] }),
    ).toThrow(SpecError);
  });

  it("builds routing rows whose remainder exits", () => {
    expect(routingMatrix(model, "job")).toEqual([
      [0, 0.25],
      [0, 0],
    ]);
  });

  it("emits arrivals at the entry only, starting at t = 0, and the spec's capacities", () => {
    const py = emitCiw(model);
    expect(py).toContain('"job": [FirstAtZero(ciw.dists.Exponential(rate=1.0 / 3.0)), None]');
    expect(py).toContain('queue_capacities=[float("inf"), 0]');
    expect(py).toContain("number_of_servers=[2, 1]");
    expect(py).toContain("HORIZON = 100.0");
    expect(py).toContain("WARMUP = 10.0");
    for (const k of kpisFor(model)) expect(py).toContain(`\\"id\\":\\"${k.id}\\"`);
  });

  it("emits a non-preemptive Ciw schedule for a shift", () => {
    const shifts = MODELS.find((m) => m.id === "shifts");
    if (shifts === undefined) throw new Error("shifts model missing");
    expect(emitCiw(shifts)).toContain(
      "ciw.Schedule(numbers_of_servers=[2, 0], shift_end_dates=[480.0, 600.0], preemption=False)",
    );
  });
});
