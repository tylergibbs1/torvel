import { MODEL_KINDS } from "@torvel/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { COMMANDS, policy, type Session } from "../src/index.ts";
import { AGENT, err, ok, session } from "./helpers.ts";

const open: Session[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((s) => s.dispose()));
});
const fresh = () => {
  const s = session({ agentPolicy: policy(["run"], []) });
  open.push(s);
  return s;
};

describe("model kinds", () => {
  it("name only commands that exist, so a kind's seam stays true", () => {
    const names = new Set(COMMANDS.map((c) => c.name));
    for (const [kind, info] of Object.entries(MODEL_KINDS)) {
      for (const command of info.commands)
        expect(names.has(command), `${kind}: ${command}`).toBe(true);
    }
  });
});

const MODEL = {
  time: { start: 0, stop: 10, dt: 0.5, units: "day" },
  stocks: [
    { name: "Backlog", initial: 50, inflows: ["orders"], outflows: ["work"], units: "jobs" },
  ],
  flows: [
    { name: "orders", equation: "demand", units: "jobs/day" },
    { name: "work", equation: "Backlog / lead_time", units: "jobs/day" },
  ],
  parameters: [
    { name: "demand", value: 10, units: "jobs/day" },
    { name: "lead_time", value: 5, units: "day" },
  ],
};

describe("system dynamics commands", () => {
  it("validate, run and round-trip a model through XMILE without a project open", async () => {
    const s = fresh();
    const check = await ok<{ ok: boolean }>(
      s,
      "sd.validate",
      { source: { format: "json", model: MODEL } },
      AGENT,
    );
    expect(check.ok).toBe(true);
    // Equilibrium: Backlog = demand · lead_time = 50, so the stock never moves.
    const run = await ok<{ final: Record<string, number>; times: number[] }>(
      s,
      "sd.run",
      { source: { format: "json", model: MODEL }, points: 3 },
      AGENT,
    );
    expect(run.final.Backlog).toBe(50);
    expect(run.times).toEqual([0, 5, 10]);
    const xmile = await ok<{ result: { format: "xmile"; text: string } }>(
      s,
      "sd.convert",
      { source: { format: "json", model: MODEL }, to: "xmile" },
      AGENT,
    );
    const back = await ok<{ final: Record<string, number> }>(
      s,
      "sd.run",
      { source: { format: "xmile", text: xmile.result.text }, overrides: { demand: 12 } },
      AGENT,
    );
    expect(back.final.Backlog).toBeGreaterThan(50);
  });

  it("reports problems from sd.validate and refuses to run them", async () => {
    const s = fresh();
    const bad = { ...MODEL, flows: [{ name: "orders", equation: "demand +" }, MODEL.flows[1]] };
    const check = await ok<{ ok: boolean; issues: { code: string }[] }>(
      s,
      "sd.validate",
      { source: { format: "json", model: bad } },
      AGENT,
    );
    expect(check.issues.map((i) => i.code)).toEqual(["syntax"]);
    const e = await err(s, "sd.run", { source: { format: "json", model: bad } }, AGENT);
    expect(e.code).toBe("validation_failed");
    expect(e.message).toContain("flows.orders.equation");
    const xml = await ok<{ ok: boolean; issues: { code: string }[] }>(
      s,
      "sd.validate",
      { source: { format: "xmile", text: "<xmile>" } },
      AGENT,
    );
    expect(xml).toMatchObject({ ok: false, issues: [{ code: "xmile" }] });
  });
});

const like = (op: "<" | ">=") => [
  { quantity: { kind: "similarNeighbors", variable: "group" }, op, value: 0.3 },
];

const SCHELLING = {
  time: { units: "day", stop: 20 },
  environment: { kind: "grid", columns: 10, rows: 10, wrap: true },
  agentTypes: [
    {
      name: "resident",
      variables: { group: 0 },
      states: ["happy", "unhappy"],
      initial: "happy",
      transitions: [
        { from: "happy", to: "unhappy", trigger: { kind: "condition", when: like("<") } },
        { from: "unhappy", to: "happy", trigger: { kind: "condition", when: like(">=") } },
        { from: "unhappy", trigger: { kind: "timeout", after: 1 }, actions: [{ kind: "move" }] },
      ],
    },
  ],
  populations: [
    { type: "resident", count: 40 },
    { type: "resident", count: 40, variables: { group: 1 } },
  ],
};

interface AbmRun {
  runs: { hash: string }[];
  mean: Record<string, Record<string, number>>;
  agents?: unknown[];
}

describe("agent-based commands", () => {
  it("validate and run a model for several seeds, reproducibly", async () => {
    const s = fresh();
    const check = await ok(s, "abm.validate", { model: SCHELLING }, AGENT);
    expect(check).toMatchObject({ ok: true, agents: 80 });
    const input = { model: SCHELLING, replications: 3 };
    const a = await ok<AbmRun>(s, "abm.run", { ...input, agents: true }, AGENT);
    const b = await ok<AbmRun>(s, "abm.run", input, AGENT);
    expect(a.runs.map((r) => r.hash)).toEqual(b.runs.map((r) => r.hash));
    expect(new Set(a.runs.map((r) => r.hash)).size).toBe(3);
    expect(a.agents).toHaveLength(80);
    expect((a.mean.resident?.happy ?? 0) + (a.mean.resident?.unhappy ?? 0)).toBe(80);
  });

  it("refuses a model with broken references", async () => {
    const s = fresh();
    const bad = { ...SCHELLING, populations: [{ type: "tenant", count: 1 }] };
    const e = await err(s, "abm.run", { model: bad }, AGENT);
    expect(e.code).toBe("validation_failed");
    expect(e.message).toContain("populations.0.type");
  });
});

describe("hybrid commands", () => {
  it("run the open project with SD demand driving its source", async () => {
    const s = session({ agentPolicy: policy(["run", "write"], []) });
    open.push(s);
    await ok(s, "sample.open", { name: "production-line" }, AGENT);
    // Demand: 10 parts an hour for the whole 168 h run, so about 1680 arrivals.
    const model = {
      sd: {
        time: { start: 0, stop: 168, dt: 1, units: "hour" },
        parameters: [{ name: "demand", value: 10 }],
      },
      couplings: [{ kind: "arrivals", source: "src_raw", rate: "demand" }],
    };
    expect(await ok(s, "hybrid.validate", { model }, AGENT)).toEqual({ ok: true, issues: [] });
    type Run = { runs: { driven: { src_raw: number } }[] };
    const r = await ok<Run>(s, "hybrid.run", { model }, AGENT);
    const driven = r.runs[0]?.driven.src_raw ?? 0;
    expect(Math.abs(driven - 1680)).toBeLessThan(4 * Math.sqrt(1680));
    const bad = { ...model, couplings: [{ kind: "arrivals", source: "nowhere", rate: "demand" }] };
    const e = await err(s, "hybrid.run", { model: bad }, AGENT);
    expect(e.code).toBe("validation_failed");
    expect(e.message).toContain("couplings.0.source");
  });

  it("warn of a loop left blocked to the end because SD could have resized it", async () => {
    const s = session({ agentPolicy: policy(["run", "write"], []) });
    open.push(s);
    await ok(s, "project.new", { name: "loop" });
    const minutes = (value: number) => ({ kind: "constant", value, unit: "min" });
    const objects = [
      {
        kind: "source",
        id: "src",
        name: "Orders",
        entityType: "part",
        interarrival: minutes(1),
        maxArrivals: 6,
      },
      { kind: "queue", id: "q", name: "Queue", capacity: { kind: "finite", value: 3 } },
      { kind: "processor", id: "srv", name: "Station", processTime: minutes(4) },
      {
        kind: "router",
        id: "again",
        name: "Again",
        rule: { kind: "roundRobin", to: ["q", "out"] },
      },
      { kind: "sink", id: "out", name: "Done" },
    ];
    const links = [
      ["src", "q"],
      ["q", "srv"],
      ["srv", "again"],
      ["again", "q"],
      ["again", "out"],
    ];
    await ok(s, "model.apply", {
      ops: [
        { op: "add_entity_type", entityType: { id: "part", name: "Part" } },
        ...objects.map((object) => ({ op: "add_object", object })),
        ...links.map(([from, to]) => ({ op: "connect", from, to })),
        { op: "set_run_settings", runSettings: { horizon: { value: 2, unit: "h" } } },
      ],
      expectedRevision: s.revision,
    });
    const model = {
      sd: {
        time: { start: 0, stop: 120, dt: 1, units: "minute" },
        auxes: [{ name: "staff", equation: "1" }],
      },
      couplings: [{ kind: "capacity", object: "srv", units: "staff" }],
    };
    type Run = { runs: { process: { completions: number }; warnings: { message: string }[] }[] };
    const [run] = (await ok<Run>(s, "hybrid.run", { model }, AGENT)).runs;
    expect(run?.process.completions).toBe(0);
    expect(run?.warnings.map((w) => w.message)).toEqual([
      'Loop "srv" → "q" → "srv" was blocked from 4 min to the end of the run; it was not ' +
        'stopped as a deadlock because the coupled model can resize "srv".',
    ]);
  });

  it("serve the bundled models, ready to run", async () => {
    const s = session({ agentPolicy: policy(["run", "write"], []) });
    open.push(s);
    type Sample = { sample: { kind: string; model: unknown; project?: string } };
    const sir = await ok<Sample>(s, "sample.model", { name: "sir-epidemic" }, AGENT);
    expect(sir.sample.kind).toBe("systemDynamics");
    const sd = await ok(
      s,
      "sd.run",
      { source: { format: "json", model: sir.sample.model } },
      AGENT,
    );
    expect(sd).toMatchObject({ steps: 2560 });
    const line = await ok<Sample>(s, "sample.model", { name: "demand-line" }, AGENT);
    await ok(s, "sample.open", { name: line.sample.project }, AGENT);
    type Run = { runs: { driven: { src_orders: number }; sd: { Placed: number } }[] };
    const r = await ok<Run>(s, "hybrid.run", { model: line.sample.model }, AGENT);
    const run = r.runs[0];
    expect(run?.driven.src_orders).toBeGreaterThan(0);
    expect(Math.abs((run?.driven.src_orders ?? 0) - (run?.sd.Placed ?? 0))).toBeLessThan(
      4 * Math.sqrt(run?.sd.Placed ?? 0),
    );
  });
});

describe("dynamics commands", () => {
  type Doc = {
    revision: number;
    document: { model: { sd?: { parameters: { name: string; value: number }[] } } };
    diagram?: unknown;
    issues: unknown[];
  };

  it("edit the stored model as one undo step, and hybrid.run uses it by default", async () => {
    const s = session({ agentPolicy: policy(["run", "write"], []) });
    open.push(s);
    await ok(s, "sample.open", { name: "demand-line" }, AGENT);
    const before = await ok<Doc>(s, "dynamics.get", {}, AGENT);
    expect(before.issues).toEqual([]);
    const demand = before.document.model.sd?.parameters.find((p) => p.name === "base_demand");
    expect(demand).toBeDefined();
    type Run = { runs: { driven: { src_orders: number } }[] };
    const base = await ok<Run>(s, "hybrid.run", {}, AGENT);

    // Zero demand: the stored model now drives no orders at all.
    await ok(
      s,
      "dynamics.apply",
      {
        expectedRevision: before.revision,
        ops: [
          {
            op: "sd",
            edit: { op: "put_sd_variable", kind: "parameter", variable: { ...demand, value: 0 } },
          },
          { op: "move_node", diagram: "stockFlow", key: "base_demand", x: 10, y: 10 },
        ],
      },
      AGENT,
    );
    const zero = await ok<Run>(s, "hybrid.run", {}, AGENT);
    expect(zero.runs[0]?.driven.src_orders).toBe(0);

    await ok(s, "history.undo", { expectedRevision: s.revision }, AGENT);
    const undone = await ok<Run>(s, "hybrid.run", {}, AGENT);
    expect(undone.runs[0]?.driven.src_orders).toBe(base.runs[0]?.driven.src_orders);
  });

  it("refuse edits that leave an invalid document, and keep fixable issues", async () => {
    const s = session({ agentPolicy: policy(["run", "write"], []) });
    open.push(s);
    await ok(s, "sample.open", { name: "warehouse" }, AGENT);
    const { revision } = await ok<Doc>(s, "dynamics.get", {}, AGENT);
    const noSd = await err(
      s,
      "dynamics.apply",
      {
        expectedRevision: revision,
        ops: [{ op: "sd", edit: { op: "remove_sd_variable", name: "x" } }],
      },
      AGENT,
    );
    expect(noSd.code).toBe("invalid_input");
    const r = await ok<{ issues: { code: string }[] }>(
      s,
      "dynamics.apply",
      {
        expectedRevision: revision,
        ops: [
          {
            op: "set_sd",
            model: {
              time: { start: 0, stop: 8, dt: 1, units: "hour" },
              auxes: [{ name: "a", equation: "missing_name" }],
            },
          },
        ],
      },
      AGENT,
    );
    expect(r.issues.map((i) => i.code)).toEqual(["sd"]);
  });
});
