import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FULL_ACCESS } from "../src/scope.ts";
import { AGENT, err, ok, session } from "./helpers.ts";

const THROUGHPUT = { scope: "system", metric: "throughputPerHour" } as const;
const OPERATORS = {
  id: "operators",
  objectId: "pool_operators",
  path: ["capacity"],
  domain: { kind: "integer", min: 2, max: 3 },
};
const sweep = {
  name: "Operators",
  horizon: { value: 4, unit: "h" },
  replications: 2,
  factors: [OPERATORS],
  method: { kind: "sweep", design: { kind: "grid" } },
  metrics: [THROUGHPUT],
};

async function sample() {
  const s = session({ agentPolicy: FULL_ACCESS });
  await ok(s, "sample.open", { name: "production-line" });
  return s;
}

describe("experiment.study", () => {
  it("runs a study through the registry and stores it as an experiment with its analysis", async () => {
    const s = await sample();
    const run = await ok<{ experimentId: string; status: string; statement: string }>(
      s,
      "experiment.study",
      { wait: true, definition: sweep },
    );
    expect(run.status).toBe("completed");
    expect(run.statement).toMatch(/Full factorial grid/);
    const got = await ok<{ study: { method: string; armsTotal: number }; arms: { id: string }[] }>(
      s,
      "results.get",
      { experimentId: run.experimentId, responseFormat: "concise" },
    );
    expect(got.study.method).toBe("sweep");
    expect(got.arms.map((a) => a.id)).toEqual(["baseline", "pt_1", "pt_2"]);
    const csv = await ok<{ content: string }>(s, "results.export", {
      experimentId: run.experimentId,
      format: "csv",
    });
    expect(csv.content).toContain("pt_2");
  });

  it("keeps a study across save and reopen", async () => {
    const s = await sample();
    const dir = join(await mkdtemp(join(tmpdir(), "torvel-study-")), "line");
    await ok(s, "project.save", { path: dir });
    const run = await ok<{ experimentId: string }>(s, "experiment.study", {
      wait: true,
      definition: sweep,
    });
    const t = session();
    await ok(t, "project.open", { path: dir });
    const got = await ok<{ result: { study: { analysis: { kind: string } } } }>(t, "results.get", {
      experimentId: run.experimentId,
      responseFormat: "detailed",
    });
    expect(got.result.study.analysis.kind).toBe("sweep");
  });

  it("names the unknown object when a factor does not exist", async () => {
    const s = await sample();
    const e = await err(s, "experiment.study", {
      definition: { ...sweep, factors: [{ ...OPERATORS, objectId: "nope" }] },
    });
    expect(e.code).toBe("validation_failed");
    expect(e.message).toMatch(/nope/);
  });

  it("is reachable by agents, whose concise read carries the statement", async () => {
    const s = await sample();
    const run = await ok<{ experimentId: string }>(
      s,
      "experiment.study",
      { wait: true, definition: sweep },
      AGENT,
    );
    const got = await ok<{ responseFormat: string; study: { statement: string } }>(
      s,
      "results.get",
      { experimentId: run.experimentId, responseFormat: "concise" },
      AGENT,
    );
    expect(got.responseFormat).toBe("concise");
    expect(got.study.statement).toMatch(/names no winner/);
  });
});
