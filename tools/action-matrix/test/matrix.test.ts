import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BASELINE_FILE, compare, editsFor, parseMatrix, runMatrix } from "../src/matrix.ts";

describe("action matrix", () => {
  it("no action does worse than baseline.json records", async () => {
    const baseline = parseMatrix(JSON.parse(readFileSync(BASELINE_FILE, "utf8")), "baseline.json");
    const now = await runMatrix();
    const diff = compare(baseline, now);
    expect(diff.regressed.map((k) => `${k}: ${baseline[k]} → ${now[k]}`)).toEqual([]);
    // A baseline entry nobody tries any more proves nothing: drop it with --bless.
    expect(diff.missing).toEqual([]);
    // Counted so the matrix cannot pass by trying nothing.
    expect(Object.keys(now).length).toBeGreaterThan(80);
  });

  it("flags an action that gets less far than before, and only that", () => {
    const diff = compare(
      { "s/a/rename": "ok", "s/b/delete": "invalid", "s/c/delete": "ok" },
      { "s/a/rename": "invalid", "s/b/delete": "ok", "s/d/delete": "ok" },
    );
    expect(diff).toEqual({
      regressed: ["s/a/rename"],
      improved: ["s/b/delete"],
      missing: ["s/c/delete"],
      added: ["s/d/delete"],
    });
  });

  it("refuses a baseline with an unknown outcome", () => {
    expect(() => parseMatrix({ "s/a/rename": "great" }, "b.json")).toThrow(/unknown outcome/);
  });

  it("only offers the edits an object supports", () => {
    const sink = { id: "k", name: "K", kind: "sink" };
    expect(Object.keys(editsFor(sink, []))).toEqual(["delete", "duplicate", "rename"]);
    const proc = {
      id: "p",
      name: "P",
      kind: "processor",
      capacity: 2,
      processTime: { kind: "uniform", min: 1, max: 3, unit: "min" },
    };
    const edits = editsFor(proc, [{ id: "c1", from: "p", to: "k" }]);
    expect(edits.distribution?.[0]).toMatchObject({
      value: { kind: "exponential", mean: 2, unit: "min" },
    });
    expect(edits.capacity?.[0]).toMatchObject({ value: 3 });
    expect(edits.reconnect).toHaveLength(2);
  });
});
