import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadSample } from "@unbuilt/fixtures";
import { planRun } from "@unbuilt/model";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  ExperimentId,
  formatCsv,
  hashProjectDir,
  importArrivalScheduleCsv,
  importEmpiricalCsv,
  interarrivalFromSchedule,
  listResultIds,
  loadResult,
  newExperimentId,
  newRunId,
  parseCsv,
  type ResultId,
  RunId,
  resultCreatedAt,
  saveResult,
  writeProjectDir,
} from "../src/index.ts";

describe("csv", () => {
  it("round-trips quoted fields and neutralizes formulas", () => {
    const text = formatCsv([
      ["a", "b,c", 'q"d'],
      ["=SUM(A1)", 1.5, null],
    ]);
    expect(parseCsv(text)).toEqual([
      ["a", "b,c", 'q"d'],
      ["'=SUM(A1)", "1.5", ""],
    ]);
  });

  it("imports empirical data with weights and reports bad rows", () => {
    const d = importEmpiricalCsv("Value,Weight\n1,2\n3,1\n", { unit: "min" });
    expect(d).toEqual({ kind: "empirical", values: [1, 3], weights: [2, 1], unit: "min" });
    expect(() => importEmpiricalCsv("value\n1\n-2\nx\n", { unit: "s" })).toThrow(/2 bad/);
    expect(() => importEmpiricalCsv("v\n1\n", { unit: "s" })).toThrow(/"value" column/);
  });

  it("turns an arrival schedule into interarrival gaps", () => {
    const s = importArrivalScheduleCsv("time,quantity\n0,1\n10,2\n25,1\n", { unit: "min" });
    expect(interarrivalFromSchedule(s)).toEqual({
      kind: "empirical",
      values: [10, 0, 15],
      unit: "min",
    });
    expect(() => importArrivalScheduleCsv("time\n5\n3\n", { unit: "s" })).toThrow(/bad cell/);
  });
});

describe("result storage", () => {
  const summarySchemas = { manifest: z.unknown(), summary: z.object({ i: z.number() }) };

  it("stores runs and experiments together and prunes the oldest beyond the bound", async () => {
    const dir = await mkdtemp(join(tmpdir(), "unbuilt-runs-"));
    const planned = planRun(loadSample("warehouse").project);
    if (!planned.ok) throw new Error("plan failed");
    const ids: ResultId[] = [];
    const retention = { maxResults: 3, maxSummaryBytes: 1000 };
    for (let i = 0; i < 4; i++) {
      const id =
        i % 2 === 0
          ? RunId.parse(`run_2026010100000${i}000_00000${i}`)
          : ExperimentId.parse(`exp_2026010100000${i}000_00000${i}`);
      ids.push(id);
      await saveResult(dir, { id, manifest: planned.plan.manifest, summary: { i } }, retention);
    }
    expect(await listResultIds(dir)).toEqual(ids.slice(1));
    const loaded = await loadResult(dir, ids[3] as ResultId, summarySchemas);
    expect(loaded.summary).toEqual({ i: 3 });
    await expect(
      saveResult(
        dir,
        { id: newRunId(), manifest: planned.plan.manifest, summary: "x".repeat(2000) },
        retention,
      ),
    ).rejects.toThrow(/exceeds/);
  });

  it("issues ids in creation order even within one millisecond", () => {
    const now = new Date();
    const ids = [newRunId(now), newExperimentId(now), newRunId(now)];
    expect([...ids].sort((a, b) => a.slice(4).localeCompare(b.slice(4)))).toEqual(ids);
    expect(Date.parse(resultCreatedAt(ids[0] as ResultId))).toBeGreaterThanOrEqual(now.getTime());
  });

  it("keeps stored results out of the canonical project hash", async () => {
    const dir = await mkdtemp(join(tmpdir(), "unbuilt-runs-"));
    await writeProjectDir(dir, loadSample("warehouse"));
    const before = await hashProjectDir(dir);
    await saveResult(dir, { id: newRunId(), manifest: {}, summary: { i: 1 } });
    expect(await hashProjectDir(dir)).toBe(before);
  });
});
