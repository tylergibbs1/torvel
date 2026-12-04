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

  // An agent reads one command's entry (catalog.list {name}) in a single result, capped at
  // 100 000 characters (apps/mcp/src/calls.ts). model.apply's input names every object kind, so
  // each new kind grows it; shared schemas are written once under $defs. The MCP result adds
  // about 7% in framing, so 85 000 here leaves room for one more family before the cap bites.
  it("keeps every command's full entry well inside what an agent reads at once", async () => {
    const s = createSession();
    for (const c of COMMANDS) {
      const r = await s.dispatch("catalog.list", { name: c.name }, { kind: "cli" });
      expect(r.ok, c.name).toBe(true);
      if (r.ok) expect(JSON.stringify(r.output).length, c.name).toBeLessThan(85_000);
    }
  });

  it("has unique shortcuts", () => {
    const keys = COMMANDS.flatMap((c) => (c.ui.key ? [c.ui.key] : []));
    expect(new Set(keys).size).toBe(keys.length);
  });
});
