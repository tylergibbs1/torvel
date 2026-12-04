import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { COMMANDS, policy } from "../src/index.ts";
import { AGENT, err, ok, session } from "./helpers.ts";

/** A saved copy of the production line, opened again read-only. */
async function viewer() {
  const dir = mkdtempSync(join(tmpdir(), "torvel-viewer-"));
  const s = session({ agentPolicy: policy(["write", "run", "export"]) });
  await ok(s, "sample.open", { name: "production-line" });
  await ok(s, "project.save", { path: dir });
  await ok(s, "project.open", { path: dir, readOnly: true });
  return { s, dir };
}

describe("viewer mode", () => {
  it("refuses every edit command by its type, before the handler runs", async () => {
    const { s } = await viewer();
    const edits = COMMANDS.filter((c) => c.undoable);
    expect(edits.map((c) => c.name)).toEqual(
      expect.arrayContaining(["model.apply", "scenario.create", "history.undo"]),
    );
    for (const c of edits) {
      const enabled = c.enabled(s);
      expect(enabled.ok, c.name).toBe(false);
      if (!enabled.ok) expect(enabled.code, c.name).toBe("read_only");
    }
    const before = s.revision;
    const e = await err(
      s,
      "model.apply",
      {
        expectedRevision: before,
        ops: [{ op: "set_parameter", objectId: "proc_assembly", path: ["capacity"], value: 3 }],
      },
      AGENT,
    );
    expect(e).toMatchObject({ code: "read_only", applied: false });
    expect(s.revision).toBe(before);
    expect((await err(s, "project.save", {})).code).toBe("read_only");
  });

  it("runs and inspects, keeping results out of the project folder", async () => {
    const { s, dir } = await viewer();
    expect(await ok(s, "project.info")).toMatchObject({ readOnly: true, dirty: false });
    await ok(s, "model.inspect", {}, AGENT);
    const run = await ok<{ runId: string }>(
      s,
      "simulation.start",
      { replications: 2, wait: true },
      AGENT,
    );
    const listed = await ok<{ results: { id: string; stored: boolean }[] }>(s, "results.list");
    expect(listed.results).toContainEqual(
      expect.objectContaining({ id: run.runId, stored: false }),
    );
    expect(existsSync(join(dir, "runs"))).toBe(false);
  });

  it("edits again once the project is reopened without readOnly", async () => {
    const { s, dir } = await viewer();
    await ok(s, "project.open", { path: dir });
    expect(await ok(s, "project.info")).toMatchObject({ readOnly: false });
    await ok(s, "model.apply", {
      expectedRevision: s.revision,
      ops: [{ op: "set_parameter", objectId: "proc_assembly", path: ["capacity"], value: 3 }],
    });
  });
});
