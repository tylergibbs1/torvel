import { OBJECT_KINDS } from "@torvel/contracts";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { opList } from "../src/catalog-split.ts";
import { defineCommand } from "../src/command.ts";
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

/** Largest edit-command entry, op or object kind: a sixth of the 100 000-character MCP cap. */
const CEILING = 16_000;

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
  // 100 000 characters (apps/mcp/src/calls.ts). Edit lists are cut to op names (one op's fields:
  // catalog.list {name, op}) and model objects to kind names (catalog.list {kind}), so neither
  // new ops nor new object families grow an entry; the edit commands stay small.
  it("keeps every command's full entry well inside what an agent reads at once", async () => {
    const s = createSession();
    for (const c of COMMANDS) {
      const r = await s.dispatch("catalog.list", { name: c.name }, { kind: "cli" });
      expect(r.ok, c.name).toBe(true);
      const size = JSON.stringify(r.ok && r.output).length;
      expect(size, c.name).toBeLessThan(c.name.startsWith("model.") ? CEILING : 4 * CEILING);
    }
  });

  it("writes no shared part that nothing in the entry points to", () => {
    // Parts shared inside object kinds outlived the kinds being cut to names: model.get_object
    // grew with every new field of any kind.
    const session = createSession();
    for (const c of COMMANDS) {
      const entry = catalogEntry(c, session, "ref");
      for (const schema of [entry.inputSchema, entry.outputSchema]) {
        const text = JSON.stringify(schema);
        for (const name of Object.keys((schema.$defs ?? {}) as object))
          expect(text, `${c.name} ${name}`).toContain(`"#/$defs/${name}"`);
      }
    }
  });

  it("gives each edit op's schema on its own, inside the same ceiling", async () => {
    const s = createSession();
    const r = await s.dispatch("catalog.list", { name: "model.apply" }, { kind: "cli" });
    if (!r.ok) throw new Error(r.error.message);
    const [entry] = (r.output as { commands: { ops: { op: string; summary: string }[] }[] })
      .commands;
    const ops = entry?.ops ?? [];
    expect(ops.map((o) => o.op)).toContain("add_object");
    for (const { op, summary } of ops) {
      expect(summary.length, op).toBeGreaterThan(10);
      const one = await s.dispatch("catalog.list", { name: "model.apply", op }, { kind: "cli" });
      if (!one.ok) throw new Error(one.error.message);
      expect(one.output).toMatchObject({ command: "model.apply", op, summary });
      expect(JSON.stringify(one.output).length, op).toBeLessThan(CEILING);
    }
  });

  it("gives each object kind's schema on its own, by kind or display label", async () => {
    const s = createSession();
    for (const kind of OBJECT_KINDS) {
      const r = await s.dispatch("catalog.list", { kind }, { kind: "cli" });
      if (!r.ok) throw new Error(r.error.message);
      expect(r.output).toMatchObject({ kind });
      expect(JSON.stringify(r.output).length, kind).toBeLessThan(CEILING);
    }
    const label = await s.dispatch("catalog.list", { kind: "Fleet Transport" }, { kind: "cli" });
    expect(label.ok && label.output).toMatchObject({ kind: "fleetTransport" });
    const add = await s.dispatch(
      "catalog.list",
      { name: "model.apply", op: "add_object" },
      { kind: "cli" },
    );
    expect(JSON.stringify(add.ok && add.output)).toContain(
      'catalog.list {\\"kind\\":\\"<kind>\\"}',
    );
  });

  it("refuses an op the command does not have, naming the ones it does", async () => {
    const s = createSession();
    const r = await s.dispatch(
      "catalog.list",
      { name: "model.apply", op: "add_thing" },
      { kind: "cli" },
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.message).toContain("add_object");
  });

  it("keeps an edit list's entry the same size however large its ops grow", () => {
    const session = createSession();
    const small = z.discriminatedUnion("op", [
      z.object({ op: z.literal("add"), name: z.string() }).strict(),
      z.object({ op: z.literal("drop"), id: z.string() }).strict(),
    ]);
    // A new object family: one op gains many large variants.
    const family = Array.from({ length: 40 }, (_, i) =>
      z.object({ kind: z.literal(`fake${i}`), size: z.number().min(0).max(i), tag: z.string() }),
    );
    const grown = z.discriminatedUnion("op", [
      z
        .object({
          op: z.literal("add"),
          name: z.string(),
          object: z.discriminatedUnion("kind", family as [(typeof family)[0]]),
        })
        .strict(),
      z.object({ op: z.literal("drop"), id: z.string() }).strict(),
    ]);
    const summaries = { add: "Adds a thing by name.", drop: "Removes a thing by id." };
    const command = (ops: typeof small | typeof grown) =>
      defineCommand({
        name: "fake.apply",
        title: "Fake",
        use: "Use in tests.",
        description: "Fake edits.",
        scope: "read",
        ui: { label: "Fake", icon: "edit" },
        input: { ops: opList(ops, summaries) },
        output: z.object({}),
        examples: [],
        handler: () => ({}),
      });
    expect(JSON.stringify(catalogEntry(command(grown), session, "ref"))).toBe(
      JSON.stringify(catalogEntry(command(small), session, "ref")),
    );
  });

  it("has unique shortcuts", () => {
    const keys = COMMANDS.flatMap((c) => (c.ui.key ? [c.ui.key] : []));
    expect(new Set(keys).size).toBe(keys.length);
  });
});
