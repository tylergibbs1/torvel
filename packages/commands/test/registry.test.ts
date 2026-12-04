import { describe, expect, it } from "vitest";
import { COMMANDS, catalogEntry, createSession } from "../src/index.ts";

const REQUIRED = [
  "project.new",
  "project.open",
  "project.save",
  "project.info",
  "sample.list",
  "sample.open",
  "model.inspect",
  "model.get_object",
  "model.validate",
  "model.apply",
  "model.diff",
  "history.undo",
  "history.redo",
  "history.list",
  "scenario.list",
  "scenario.create",
  "scenario.update",
  "scenario.delete",
  "simulation.start",
  "simulation.status",
  "simulation.step",
  "simulation.advance",
  "simulation.history",
  "simulation.motion",
  "simulation.cancel",
  "experiment.run",
  "experiment.status",
  "experiment.cancel",
  "results.get",
  "results.compare",
  "results.export",
  "catalog.list",
];

/** Writes that replace the whole document or touch no model state skip expectedRevision. */
const UNREVISIONED_WRITES = new Set([
  "project.new",
  "project.open",
  "project.save",
  "sample.open",
  "approval.accept",
  "approval.reject",
  "permissions.set",
  "agent.create_token",
  "agent.revoke_token",
  "layout.store_underlay",
]);

describe("command registry", () => {
  it("has every required command", () => {
    const names = COMMANDS.map((c) => c.name);
    for (const n of REQUIRED) expect(names).toContain(n);
  });

  it.each(COMMANDS.map((c) => [c.name, c] as const))(
    "%s: examples parse, metadata is complete",
    (_n, c) => {
      expect(c.examples.length).toBeGreaterThan(0);
      for (const e of c.examples) {
        const r = c.input.safeParse(e.input);
        expect(
          r.success,
          `${c.name} example "${e.title}": ${r.success ? "" : r.error.message}`,
        ).toBe(true);
      }
      expect(c.ui.label).toMatch(/^[A-Z][A-Za-z]*( [A-Z][A-Za-z]*)*$/);
      expect(c.ui.icon).toMatch(/^[a-z0-9-]+$/);
      if (c.scope === "write" && !UNREVISIONED_WRITES.has(c.name)) expect(c.revisioned).toBe(true);
    },
  );

  it("publishes JSON schemas and enabled state in the catalog", () => {
    const s = createSession();
    for (const c of COMMANDS) {
      const entry = catalogEntry(c, s);
      expect(entry.inputSchema.type).toBe("object");
    }
    const apply = catalogEntry(
      COMMANDS.find((c) => c.name === "model.apply") as (typeof COMMANDS)[number],
      s,
    );
    expect(apply.enabled).toEqual({ ok: false, reason: expect.stringContaining("No project") });
    expect((apply.inputSchema.required as string[]).sort()).toEqual(["expectedRevision", "ops"]);
  });

  it("has unique shortcuts", () => {
    const keys = COMMANDS.flatMap((c) => (c.ui.key ? [c.ui.key] : []));
    expect(new Set(keys).size).toBe(keys.length);
  });
});
