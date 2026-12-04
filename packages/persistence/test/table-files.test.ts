import { mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canonicalJson, Project, type ProjectInput } from "@torvel/contracts";
import { REFERENCE_FIXTURES } from "@torvel/fixtures";
import { emptyDynamics } from "@torvel/hybrid";
import { executeRun, hashModel, planRun } from "@torvel/model";
import { describe, expect, it } from "vitest";
import { emptyLayout, readProjectDir, writeProjectDir } from "../src/index.ts";

const tempDir = () => mkdtemp(join(tmpdir(), "torvel-tables-"));

const fixture = (id: string): ProjectInput => {
  const f = REFERENCE_FIXTURES.find((x) => x.id === id);
  if (f === undefined) throw new Error(id);
  return f.project;
};

/** Cells a naive CSV writer would change: quotes, separators, edges, formula-like text. */
const AWKWARD = Project.parse({
  schemaVersion: 1,
  name: "awkward",
  model: {
    tables: [
      {
        id: "notes",
        name: "Notes",
        columns: [
          { name: "text", type: "string" },
          { name: "x", type: "number" },
        ],
        rows: [
          ['say "hi", then\nleave', 0.1 + 0.2],
          ["  padded ", 1e-7],
          ["", -0],
          ["=1+1", 123456789012345680000],
          ["-x", -2.5],
        ],
      },
      {
        id: "one",
        name: "One column",
        columns: [{ name: "v", type: "string" }],
        rows: [[""], ["a"]],
      },
    ],
  },
  runSettings: { horizon: { value: 1, unit: "h" } },
});

const files = (project: Project) => ({ project, layout: emptyLayout(), dynamics: emptyDynamics() });

describe("tables on disk", () => {
  it("keep rows in tables/<id>.csv with a hash in project.json, and read back exactly", async () => {
    const dir = await tempDir();
    await writeProjectDir(dir, files(AWKWARD));
    const stored = JSON.parse(await readFile(join(dir, "project.json"), "utf8"));
    expect(stored.model.tables[0]).toEqual({
      id: "notes",
      name: "Notes",
      columns: AWKWARD.model.tables?.[0]?.columns,
      file: "tables/notes.csv",
      sha256: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
    expect((await readdir(join(dir, "tables"))).sort()).toEqual(["notes.csv", "one.csv"]);
    const loaded = await readProjectDir(dir);
    expect(canonicalJson(loaded.project)).toBe(canonicalJson(AWKWARD));
    expect(loaded.tablesChangedOnDisk).toEqual([]);
  });

  it("read a file edited outside Torvel as it is now and say so", async () => {
    const dir = await tempDir();
    await writeProjectDir(dir, files(AWKWARD));
    await writeFile(join(dir, "tables", "one.csv"), "v\nb\n");
    const loaded = await readProjectDir(dir);
    expect(loaded.project.model.tables?.[1]?.rows).toEqual([["b"]]);
    expect(loaded.tablesChangedOnDisk).toEqual(["one"]);
  });

  it("refuse a file whose header or numbers do not fit the columns", async () => {
    const dir = await tempDir();
    await writeProjectDir(dir, files(AWKWARD));
    await writeFile(join(dir, "tables", "notes.csv"), "text,x\na,lots\n");
    await expect(readProjectDir(dir)).rejects.toMatchObject({ code: "malformed_file" });
    await writeFile(join(dir, "tables", "notes.csv"), "x,text\n1,a\n");
    await expect(readProjectDir(dir)).rejects.toMatchObject({ code: "malformed_file" });
  });

  it("remove the file of a table the project no longer has", async () => {
    const dir = await tempDir();
    await writeProjectDir(dir, files(AWKWARD));
    const fewer = {
      ...AWKWARD,
      model: { ...AWKWARD.model, tables: AWKWARD.model.tables?.slice(0, 1) },
    };
    await writeProjectDir(dir, files(fewer));
    expect(await readdir(join(dir, "tables"))).toEqual(["notes.csv"]);
  });

  it("load an old project with inline rows unchanged, then store it as files with identical runs", async () => {
    const dir = await tempDir();
    const inline = Project.parse(fixture("trace-arrivals"));
    await writeFile(join(dir, "project.json"), JSON.stringify(inline));
    const old = await readProjectDir(dir);
    expect(hashModel(old.project.model)).toBe(hashModel(inline.model));
    await writeProjectDir(dir, old);
    const moved = await readProjectDir(dir);
    expect(JSON.parse(await readFile(join(dir, "project.json"), "utf8")).model.tables[0].rows).toBe(
      undefined,
    );
    expect(hashModel(moved.project.model)).toBe(hashModel(inline.model));
    const outcomes = (p: Project) => {
      const planned = planRun(p, {});
      if (!planned.ok) throw new Error(JSON.stringify(planned.issues));
      return JSON.stringify(executeRun(planned.plan).outcomes);
    };
    expect(outcomes(moved.project)).toBe(outcomes(inline));
  });
});
