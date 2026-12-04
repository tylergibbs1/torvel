import { ModelObject, OBJECT_KINDS } from "@torvel/contracts";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { cutToKinds, opList, opSchema } from "../src/catalog-split.ts";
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

/**
 * Largest single op's entry, its kind lines included. An op's schema no longer grows with the
 * object kinds; only its kind lines do, one short line per kind.
 */
const OP_CEILING = 12_000;
/** Longest kind line in an op's list, as JSON. */
const KIND_LINE = 140;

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
      expect(JSON.stringify(one.output).length, op).toBeLessThan(OP_CEILING);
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
      'catalog.list {\\"name\\":\\"model.apply\\",\\"op\\":\\"add_object\\"}',
    );
  });

  it("lists the kinds an op takes, one line each, and gives one kind with name and op", async () => {
    const s = createSession();
    const r = await s.dispatch(
      "catalog.list",
      { name: "model.apply", op: "add_object" },
      { kind: "cli" },
    );
    if (!r.ok) throw new Error(r.error.message);
    const { kinds, inputSchema } = r.output as {
      kinds: { kind: string; label: string; summary: string }[];
      inputSchema: unknown;
    };
    expect(kinds.map((k) => k.kind)).toEqual([...OBJECT_KINDS]);
    for (const line of kinds) {
      expect(line.summary.length, line.kind).toBeGreaterThan(20);
      expect(JSON.stringify(line).length, line.kind).toBeLessThan(KIND_LINE);
    }
    // No kind reaches the op's schema, not even by name.
    for (const kind of OBJECT_KINDS)
      expect(JSON.stringify(inputSchema), kind).not.toContain(`"${kind}"`);
    const tank = await s.dispatch(
      "catalog.list",
      { name: "model.apply", op: "add_object", kind: "Tank" },
      { kind: "cli" },
    );
    expect(tank.ok && tank.output).toMatchObject({ command: "model.apply", kind: "tank" });
    const noObject = await s.dispatch(
      "catalog.list",
      { name: "model.apply", op: "connect", kind: "tank" },
      { kind: "cli" },
    );
    expect(noObject.ok).toBe(false);
  });

  it("keeps an op that takes objects byte for byte the same when a kind family is added", () => {
    // A new family: ten kinds with fields of their own, in a union cut like ModelObject.
    const family = Array.from({ length: 10 }, (_, i) =>
      z.object({ kind: z.literal(`fake${i}`), size: z.number().max(i), tag: z.string() }).strict(),
    );
    const grown = cutToKinds(z.discriminatedUnion("kind", [...ModelObject.options, ...family]));
    const op = (object: z.ZodType) =>
      z.discriminatedUnion("op", [z.object({ op: z.literal("add"), object }).strict()]);
    const command = (object: z.ZodType) =>
      defineCommand({
        name: "fake.apply",
        title: "Fake",
        use: "Use in tests.",
        description: "Fake edits.",
        scope: "read",
        ui: { label: "Fake", icon: "edit" },
        input: { ops: opList(op(object), { add: "Adds an object." }) },
        output: z.object({}),
        examples: [],
        handler: () => ({}),
      });
    const before = opSchema(command(ModelObject), "add");
    const after = opSchema(command(grown), "add");
    expect(JSON.stringify(after?.inputSchema)).toBe(JSON.stringify(before?.inputSchema));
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
