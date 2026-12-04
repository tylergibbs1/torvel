import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { PROJECT_SCHEMA_VERSION, Project } from "@torvel/contracts";
import { rawSample } from "@torvel/fixtures";
import { executeRun, planRun } from "@torvel/model";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  createMigrator,
  type JsonObject,
  pinObjectField,
  pinRunSetting,
} from "../src/migrations.ts";

const identity = (r: JsonObject) => r;

describe("result-affecting default changes", () => {
  // A made-up change: queues defaulted to "fifo" before schema 2 and to "lifo" from 2 on.
  const migrator = createMigrator([{ from: 1, migrate: identity }], 2, [
    {
      changedIn: 2,
      what: "queue discipline default fifo → lifo",
      pin: pinObjectField("queue", "discipline", "fifo"),
    },
  ]);

  it("writes the old default into an older project that relied on it", () => {
    const out = migrator.migrate(
      {
        schemaVersion: 1,
        model: {
          objects: [
            { id: "q1", kind: "queue" },
            { id: "q2", kind: "queue", discipline: "priority" },
            { id: "p1", kind: "processor" },
          ],
        },
      },
      "project.json",
    );
    expect(out.raw.model).toEqual({
      objects: [
        { id: "q1", kind: "queue", discipline: "fifo" },
        { id: "q2", kind: "queue", discipline: "priority" },
        { id: "p1", kind: "processor" },
      ],
    });
  });

  it("leaves a project saved after the change on the new default", () => {
    const raw = { schemaVersion: 2, model: { objects: [{ id: "q1", kind: "queue" }] } };
    expect(migrator.migrate(raw, "project.json").raw).toEqual(raw);
  });

  it("pins run settings too", () => {
    const m = createMigrator([{ from: 1, migrate: identity }], 2, [
      { changedIn: 2, what: "replications 1 → 5", pin: pinRunSetting("replications", 1) },
    ]);
    expect(m.migrate({ schemaVersion: 1, runSettings: {} }, "p.json").raw.runSettings).toEqual({
      replications: 1,
    });
  });

  it("refuses a default change without a schema version bump", () => {
    const change = { changedIn: 2, what: "x", pin: identity };
    expect(() => createMigrator([], 1, [change])).toThrow(/PROJECT_SCHEMA_VERSION/);
    expect(() => createMigrator([], 1, [{ ...change, changedIn: 1 }])).toThrow(
      /PROJECT_SCHEMA_VERSION/,
    );
  });

  it("keeps the old KPI for a project saved before the change", () => {
    // The production-line sample as an older project: its queues leave discipline to the default.
    const old = structuredClone(rawSample("production-line").project) as {
      schemaVersion: number;
      model: { objects: JsonObject[] };
      runSettings: JsonObject;
    };
    for (const o of old.model.objects) if (o.kind === "queue") delete o.discipline;
    const migrated = migrator.migrate(old, "project.json").raw;
    // Parsed as the current schema; the made-up version 2 exists only in this migrator.
    const kpi = (raw: unknown) => {
      const project = Project.parse({ ...(raw as JsonObject), schemaVersion: 1 });
      const planned = planRun(project, {
        settings: { ...project.runSettings, replications: 1 },
      });
      if (!planned.ok) throw new Error(JSON.stringify(planned.issues));
      const [outcome] = executeRun(planned.plan).outcomes;
      if (outcome?.status !== "completed") throw new Error("run did not complete");
      return outcome.result.system.completions;
    };
    const queues = (migrated.model as { objects: JsonObject[] }).objects.filter(
      (o) => o.kind === "queue",
    );
    expect(queues.every((q) => q.discipline === "fifo")).toBe(true);
    expect(kpi(migrated)).toBe(kpi(rawSample("production-line").project));
  });
});

/**
 * Every default in the project schema, keyed by where it applies (union members by their
 * `kind`, so adding a kind moves nothing). Read with `defaultsAt` below.
 */
function projectDefaults(): Record<string, unknown> {
  const schema = z.toJSONSchema(Project, { io: "input", unrepresentable: "any" });
  const found: Record<string, unknown> = {};
  const kindOf = (n: unknown) => {
    const props = (n as { properties?: { kind?: { const?: unknown } } }).properties;
    return typeof props?.kind?.const === "string" ? props.kind.const : null;
  };
  const walk = (node: unknown, path: string) => {
    if (Array.isArray(node)) {
      node.forEach((n, i) => {
        walk(n, `${path}/${kindOf(n) ?? i}`);
      });
      return;
    }
    if (typeof node !== "object" || node === null) return;
    for (const [k, v] of Object.entries(node)) {
      if (k === "default") found[path] = v;
      else if (k === "properties" && typeof v === "object" && v !== null) {
        // Property names are data, not keywords: a field called "default" is still a field.
        for (const [name, sub] of Object.entries(v)) walk(sub, `${path}.${name}`);
      } else walk(v, path === "" && k === "$defs" ? "$defs" : path);
    }
  };
  walk(schema, "");
  return found;
}

const RECORD = new URL(`./project-defaults.v${PROJECT_SCHEMA_VERSION}.json`, import.meta.url);

/**
 * The defaults recorded for this schema version are a contract: saved projects that left a field
 * unset got that value. Changing or removing one needs a schema bump and an entry in
 * PROJECT_RESULT_DEFAULTS (then a new record file is written for the new version). New defaults
 * for new fields are added to the record with TORVEL_RECORD_DEFAULTS=1.
 */
describe("project defaults", () => {
  it("only change together with the schema version", () => {
    const now = projectDefaults();
    if (!existsSync(RECORD) || process.env.TORVEL_RECORD_DEFAULTS === "1") {
      const old = existsSync(RECORD) ? JSON.parse(readFileSync(RECORD, "utf8")) : {};
      writeFileSync(RECORD, `${JSON.stringify({ ...now, ...old }, null, 2)}\n`);
    }
    const recorded = JSON.parse(readFileSync(RECORD, "utf8")) as Record<string, unknown>;
    const changed = Object.keys(recorded).filter(
      (k) => JSON.stringify(recorded[k]) !== JSON.stringify(now[k]),
    );
    expect(
      changed,
      `Changed defaults ${changed.join(", ")}: bump PROJECT_SCHEMA_VERSION and pin the old values in PROJECT_RESULT_DEFAULTS (packages/persistence/src/migrations.ts)`,
    ).toEqual([]);
    const added = Object.keys(now).filter((k) => !(k in recorded));
    expect(
      added,
      "New defaults: record them with TORVEL_RECORD_DEFAULTS=1 (adding one needs no bump)",
    ).toEqual([]);
  });
});
