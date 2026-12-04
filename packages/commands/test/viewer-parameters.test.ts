import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Scenario } from "@torvel/contracts";
import { describe, expect, it } from "vitest";
import { policy } from "../src/index.ts";
import { AGENT, err, ok, session } from "./helpers.ts";

const OPERATORS = {
  id: "operators",
  label: "Assembly operators",
  objectId: "pool_operators",
  path: ["capacity"],
  range: { kind: "number", min: 1, max: 6, integer: true },
} as const;

/** The production line saved with one viewer parameter, then opened read-only. */
async function viewer(parameter: object = OPERATORS) {
  const dir = mkdtempSync(join(tmpdir(), "torvel-viewer-params-"));
  const s = session({ agentPolicy: policy(["read", "run", "export"]) });
  await ok(s, "sample.open", { name: "production-line" });
  await ok(s, "viewer.allow", { expectedRevision: s.revision, parameter });
  await ok(s, "project.save", { path: dir });
  await ok(s, "project.open", { path: dir, readOnly: true });
  return { s, dir, saved: readFileSync(join(dir, "project.json"), "utf8") };
}

type State = { parameters: { id: string; saved: number; value: number; changed: boolean }[] };

/** The hashes of the models a result was computed from (its manifest names each). */
const hashes = (result: unknown): string[] =>
  [...JSON.stringify(result).matchAll(/"(?:base)?[mM]odelHash":"([0-9a-f]{64})"/g)].map(
    (m) => m[1] ?? "",
  );

/** The hash of the model a run of `scenario` simulated. */
async function modelOfRun(s: ReturnType<typeof session>, scenario = "baseline"): Promise<string> {
  const run = await ok<{ runId: string }>(
    s,
    "simulation.start",
    {
      scenario,
      replications: 1,
      seed: 7,
      horizon: { value: 8, unit: "h" },
      warmup: { value: 0, unit: "h" },
      wait: true,
    },
    AGENT,
  );
  const result = await ok<{ manifest: { modelHash: string } }>(
    s,
    "results.get",
    { runId: run.runId },
    AGENT,
  );
  return result.manifest.modelHash;
}

describe("viewer parameters", () => {
  it("refuses a range the model rejects, a field that is not a number and an unknown scenario", async () => {
    const s = session();
    await ok(s, "sample.open", { name: "production-line" });
    const allow = (parameter: object) =>
      err(s, "viewer.allow", { expectedRevision: s.revision, parameter });
    // Capacity 0 is not a valid pool, so a viewer must never be able to pick it.
    expect(
      (await allow({ ...OPERATORS, range: { kind: "number", min: 0, max: 6 } })).message,
    ).toContain("rejects 0");
    expect((await allow({ ...OPERATORS, path: ["name"] })).message).toContain("not a number");
    expect((await allow({ ...OPERATORS, scenarios: ["nowhere"] })).message).toContain('"nowhere"');
  });

  it("lets a viewer change only allowed parameters, within bounds, and never the saved project", async () => {
    const { s, dir, saved } = await viewer();
    const listed = await ok<State>(s, "viewer.parameters", {}, AGENT);
    expect(listed.parameters).toEqual([
      expect.objectContaining({ id: "operators", saved: 2, value: 2, changed: false }),
    ]);
    expect((await err(s, "viewer.set", { values: { operators: 9 } }, AGENT)).message).toContain(
      "from 1 to 6",
    );
    expect((await err(s, "viewer.set", { values: { operators: 2.5 } }, AGENT)).code).toBe(
      "invalid_input",
    );
    expect((await err(s, "viewer.set", { values: { cutting: 2 } }, AGENT)).code).toBe(
      "invalid_input",
    );
    const set = await ok<State>(s, "viewer.set", { values: { operators: 1 } }, AGENT);
    expect(set.parameters[0]).toMatchObject({ saved: 2, value: 1, changed: true });
    expect(await ok(s, "project.info")).toMatchObject({ readOnly: true, dirty: false });
    expect(readFileSync(join(dir, "project.json"), "utf8")).toBe(saved);
  });

  it("runs with the viewer's values, and with the saved ones again after a reset", async () => {
    const { s } = await viewer();
    const before = await modelOfRun(s);
    await ok(s, "viewer.set", { values: { operators: 1 } }, AGENT);
    expect(await modelOfRun(s)).not.toBe(before);
    await ok(s, "viewer.reset", {}, AGENT);
    expect(await modelOfRun(s)).toBe(before);
  });

  it("says which value the latest run of the scenario started with, and keeps it while the next changes", async () => {
    const { s } = await viewer();
    const first = (
      await ok<State & { parameters: { lastRun: number | null }[] }>(
        s,
        "viewer.parameters",
        {},
        AGENT,
      )
    ).parameters[0];
    expect(first).toMatchObject({ value: 2, lastRun: null });
    await ok(s, "viewer.set", { values: { operators: 3 } }, AGENT);
    await modelOfRun(s);
    await ok(s, "viewer.set", { values: { operators: 5 } }, AGENT);
    const after = await ok<{ parameters: { value: number; lastRun: number | null }[] }>(
      s,
      "viewer.parameters",
      {},
      AGENT,
    );
    expect(after.parameters[0]).toMatchObject({ value: 5, lastRun: 3 });
    // A run of another scenario says nothing about this one's.
    await modelOfRun(s, "faster_repair");
    const other = await ok<{ parameters: { lastRun: number | null }[] }>(
      s,
      "viewer.parameters",
      {},
      AGENT,
    );
    expect(other.parameters[0]?.lastRun).toBeNull();
    // Resetting the what-if leaves the record of what ran.
    await modelOfRun(s);
    await ok(s, "viewer.reset", {}, AGENT);
    const reset = await ok<{ parameters: { value: number; lastRun: number | null }[] }>(
      s,
      "viewer.parameters",
      {},
      AGENT,
    );
    expect(reset.parameters[0]).toMatchObject({ value: 2, lastRun: 5 });
  });

  it("says where each saved value comes from: the project, or the scenario's own change", async () => {
    const { s } = await viewer();
    type Ref = { parameters: { saved: number; savedIn: string }[] };
    const base = await ok<Ref>(s, "viewer.parameters", {}, AGENT);
    expect(base.parameters[0]).toMatchObject({ saved: 2, savedIn: "project" });
    // assembly_three_stations sets the operators itself; faster_repair leaves them as the project has them.
    const own = await ok<Ref>(
      s,
      "viewer.parameters",
      { scenario: "assembly_three_stations" },
      AGENT,
    );
    expect(own.parameters[0]).toMatchObject({ saved: 3, savedIn: "scenario" });
    const kept = await ok<Ref>(s, "viewer.parameters", { scenario: "faster_repair" }, AGENT);
    expect(kept.parameters[0]).toMatchObject({ saved: 2, savedIn: "project" });
  });

  it("keeps a change to one scenario out of the others", async () => {
    const { s } = await viewer();
    const repair = await modelOfRun(s, "faster_repair");
    await ok(s, "viewer.set", { values: { operators: 1 } }, AGENT);
    // The baseline change is written into the base model; other scenarios restore the saved value.
    expect(await modelOfRun(s, "faster_repair")).toBe(repair);
    await ok(s, "viewer.set", { scenario: "faster_repair", values: { operators: 1 } }, AGENT);
    expect(await modelOfRun(s, "faster_repair")).not.toBe(repair);
  });

  it("offers a parameter only in the scenarios it names", async () => {
    const { s } = await viewer({ ...OPERATORS, scenarios: ["faster_repair"] });
    expect((await ok<State>(s, "viewer.parameters", {}, AGENT)).parameters).toEqual([]);
    expect((await err(s, "viewer.set", { values: { operators: 3 } }, AGENT)).code).toBe(
      "invalid_input",
    );
    await ok(s, "viewer.set", { scenario: "faster_repair", values: { operators: 3 } }, AGENT);
  });

  it("uses the viewer's values in experiments", async () => {
    const { s } = await viewer();
    const mean = async () => {
      const out = await ok<{ experimentId: string }>(
        s,
        "experiment.run",
        {
          wait: true,
          definition: {
            name: "Headcount",
            horizon: { value: 8, unit: "h" },
            replications: 2,
            metrics: [{ scope: "system", metric: "throughputPerHour" }],
          },
        },
        AGENT,
      );
      return hashes(await ok(s, "results.get", { experimentId: out.experimentId }, AGENT));
    };
    const saved = await mean();
    await ok(s, "viewer.set", { values: { operators: 1 } }, AGENT);
    expect(saved.length).toBeGreaterThan(0);
    expect(await mean()).not.toEqual(saved);
  });

  it("exports the changes as a scenario the owner can add", async () => {
    const { s, dir } = await viewer();
    await ok(s, "viewer.set", { scenario: "faster_repair", values: { operators: 4 } }, AGENT);
    const path = join(mkdtempSync(join(tmpdir(), "torvel-export-")), "four.json");
    const out = await ok<{ path: string }>(s, "viewer.export_scenario", {
      from: "faster_repair",
      id: "four_operators",
      name: "Four operators",
      path,
    });
    const scenario = Scenario.parse(JSON.parse(readFileSync(out.path, "utf8")));
    // The scenario's own patch first, then the viewer's change.
    expect(scenario.patches.map((p) => p.objectId)).toEqual(["proc_cutting", "pool_operators"]);
    await ok(s, "project.open", { path: dir });
    await ok(s, "scenario.create", { expectedRevision: s.revision, scenario });
  });

  it("is a viewer-only change: refused while the project is open for editing", async () => {
    const s = session();
    await ok(s, "sample.open", { name: "production-line" });
    await ok(s, "viewer.allow", { expectedRevision: s.revision, parameter: OPERATORS });
    expect((await err(s, "viewer.set", { values: { operators: 3 } })).code).toBe(
      "command_disabled",
    );
  });
});
