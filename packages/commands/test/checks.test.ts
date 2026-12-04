import { describe, expect, it } from "vitest";
import { policy } from "../src/index.ts";
import { AGENT, err, ok, session } from "./helpers.ts";

const THROUGHPUT = { scope: "system", metric: "throughputPerHour" } as const;
const SHORT = {
  replications: 3,
  horizon: { value: 8, unit: "h" },
  warmup: { value: 1, unit: "h" },
};

async function sample() {
  const s = session({ agentPolicy: policy(["write", "run"], []) });
  await ok(s, "sample.open", { name: "production-line" });
  return s;
}

describe("model.apply reports the validation issues an edit introduced", () => {
  it("names the objects of new issues and keeps the edit", async () => {
    const s = await sample();
    const out = await ok<{ revision: number; newIssues: { object: string }[]; alert: string }>(
      s,
      "model.apply",
      {
        expectedRevision: s.revision,
        ops: [{ op: "disconnect", from: "router_quality", to: "sink_shipped" }],
      },
      AGENT,
    );
    expect(out.newIssues.length).toBeGreaterThan(0);
    expect(out.newIssues.map((i) => i.object)).toContain("Shipped");
    expect(out.alert).toContain(`Applied as revision ${out.revision}`);
    expect(out.alert).toContain('Sink "Shipped"');
    expect(out.alert).not.toContain("sink_shipped");
    expect(s.revision).toBe(out.revision);
  });

  it("reports nothing for an edit that introduces no issue", async () => {
    const s = await sample();
    const out = await ok<{ newIssues: unknown[]; alert: string | null }>(
      s,
      "model.apply",
      {
        expectedRevision: s.revision,
        ops: [{ op: "set_parameter", objectId: "proc_assembly", path: ["capacity"], value: 2 }],
      },
      AGENT,
    );
    expect(out.newIssues).toEqual([]);
    expect(out.alert).toBeNull();
  });
});

describe("expect on simulation.start", () => {
  it("passes a met expectation and reports what was measured", async () => {
    const s = await sample();
    const out = await ok<{ alert: string | null; expectation: { ok: boolean; checks: unknown[] } }>(
      s,
      "simulation.start",
      { ...SHORT, wait: true, expect: [{ metric: THROUGHPUT, min: 0.001 }] },
      AGENT,
    );
    expect(out.expectation.ok).toBe(true);
    expect(out.alert).toBeNull();
  });

  it("flags a missed expectation, keeps the run and records it on the job", async () => {
    const s = await sample();
    const out = await ok<{
      jobId: string;
      runId: string;
      alert: string;
      expectation: { ok: boolean };
    }>(
      s,
      "simulation.start",
      { ...SHORT, wait: true, expect: [{ metric: THROUGHPUT, min: 1e9 }] },
      AGENT,
    );
    expect(out.expectation.ok).toBe(false);
    expect(out.alert).toContain("system throughputPerHour expected ≥ 1000000000");
    expect(out.alert).toContain(out.runId);
    const job = await ok<{ alert: string }>(s, "simulation.status", { jobId: out.jobId });
    expect(job.alert).toBe(out.alert);
    const listed = await ok<{ runs: { runId: string }[] }>(s, "results.list", {});
    expect(JSON.stringify(listed)).toContain(out.runId);
  });

  it("names objects in labels and refuses unknown objects before running", async () => {
    const s = await sample();
    const out = await ok<{ expectation: { checks: { label: string }[] } }>(
      s,
      "simulation.start",
      {
        ...SHORT,
        wait: true,
        expect: [
          { metric: { scope: "object", objectId: "proc_cutting", metric: "busyFraction" }, max: 1 },
        ],
      },
      AGENT,
    );
    expect(out.expectation.checks[0]?.label).toBe("Cutting busyFraction");
    const e = await err(
      s,
      "simulation.start",
      { expect: [{ metric: { scope: "object", objectId: "nope", metric: "entered" }, min: 1 }] },
      AGENT,
    );
    expect(e.code).toBe("invalid_input");
    expect(e.message).toContain('"nope"');
  });

  it("refuses an expectation without bounds", async () => {
    const s = await sample();
    const e = await err(s, "simulation.start", { expect: [{ metric: THROUGHPUT }] }, AGENT);
    expect(e.code).toBe("invalid_input");
  });
});

describe("expect on experiment.run", () => {
  it("checks the paired difference of a candidate and adds unlisted metrics", async () => {
    const s = await sample();
    const out = await ok<{
      alert: string | null;
      expectation: { checks: { arm: string; of: string; ok: boolean }[] };
    }>(
      s,
      "experiment.run",
      {
        wait: true,
        definition: {
          name: "Third operator",
          horizon: { value: 8, unit: "h" },
          replications: 3,
          candidates: [
            { id: "ops3", patches: [{ objectId: "pool_operators", path: ["capacity"], value: 3 }] },
          ],
          metrics: [{ scope: "system", metric: "wipMean" }],
        },
        expect: [{ arm: "ops3", of: "difference", metric: THROUGHPUT, min: 1e9 }],
      },
      AGENT,
    );
    expect(out.expectation.checks[0]).toMatchObject({ arm: "ops3", of: "difference", ok: false });
    expect(out.alert).toContain("ops3: system throughputPerHour (difference vs baseline)");
  });

  it("refuses an arm that is not in the experiment", async () => {
    const s = await sample();
    const e = await err(
      s,
      "experiment.run",
      {
        definition: {
          name: "x",
          horizon: { value: 1, unit: "h" },
          replications: 2,
          metrics: [THROUGHPUT],
        },
        expect: [{ arm: "ghost", metric: THROUGHPUT, min: 1 }],
      },
      AGENT,
    );
    expect(e.code).toBe("invalid_input");
    expect(e.message).toContain('"ghost"');
  });
});
