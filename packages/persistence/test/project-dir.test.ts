import { mkdtemp, readdir, readFile, stat, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canonicalJson, TorvelError } from "@torvel/contracts";
import { loadSample } from "@torvel/fixtures";
import { describe, expect, it } from "vitest";
import {
  createMigrator,
  defaultAppDataDir,
  importAsset,
  PROJECT_GITIGNORE,
  parseAssetPath,
  RecoveryStore,
  readAsset,
  readProjectDir,
  resolveAsset,
  writeProjectDir,
} from "../src/index.ts";

const tempDir = () => mkdtemp(join(tmpdir(), "torvel-persist-"));

async function expectCode(p: Promise<unknown>, code: string): Promise<TorvelError> {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(TorvelError);
  expect((err as TorvelError).code).toBe(code);
  return err as TorvelError;
}

describe("project directory", () => {
  // A save that changes a file costs (files + 1) device flushes (F_FULLFSYNC on
  // macOS, about 5-15 ms each); unchanged files are skipped. 100 cycles stay well
  // under a second alone; 20 s bounds them on a saturated full-suite run.
  it("preserves ids, units and settings across 100 save/reopen cycles", {
    timeout: 20_000,
  }, async () => {
    const dir = await tempDir();
    const sample = loadSample("production-line");
    const original = canonicalJson({
      project: sample.project,
      layout: sample.layout,
      dynamics: sample.dynamics,
    });
    let files = { project: sample.project, layout: sample.layout, dynamics: sample.dynamics };
    for (let i = 0; i < 100; i++) {
      await writeProjectDir(dir, files);
      const loaded = await readProjectDir(dir);
      files = { project: loaded.project, layout: loaded.layout, dynamics: loaded.dynamics };
    }
    expect(canonicalJson(files)).toBe(original);
    const text = await readFile(join(dir, "project.json"), "utf8");
    expect(text).toBe(`${canonicalJson(JSON.parse(text), 2)}\n`);
  });

  it("rewrites only files whose content changed and leaves no temp files", async () => {
    const dir = await tempDir();
    const sample = loadSample("warehouse");
    await writeProjectDir(dir, sample);
    const layoutBefore = await stat(join(dir, "layout.json"));
    const projectBefore = await stat(join(dir, "project.json"));
    await writeProjectDir(dir, sample);
    expect((await stat(join(dir, "layout.json"))).mtimeMs).toBe(layoutBefore.mtimeMs);
    expect((await stat(join(dir, "project.json"))).mtimeMs).toBe(projectBefore.mtimeMs);
    await writeProjectDir(dir, { ...sample, project: { ...sample.project, name: "Renamed" } });
    expect((await stat(join(dir, "layout.json"))).mtimeMs).toBe(layoutBefore.mtimeMs);
    expect((await readProjectDir(dir)).project.name).toBe("Renamed");
    expect((await readdir(dir)).filter((f) => f.endsWith(".tmp"))).toEqual([]);
  });

  it("adds a .gitignore for regenerable files once and never overwrites the user's", async () => {
    const dir = await tempDir();
    await writeProjectDir(dir, loadSample("warehouse"));
    expect(await readFile(join(dir, ".gitignore"), "utf8")).toBe(PROJECT_GITIGNORE);
    expect(PROJECT_GITIGNORE).toMatch(/^runs\/$/m);
    const doc = await readFile(
      join(import.meta.dirname, "../../../docs/project-format.md"),
      "utf8",
    );
    expect(doc, "docs/project-format.md shows the .gitignore Torvel writes").toContain(
      PROJECT_GITIGNORE,
    );
    await writeFile(join(dir, ".gitignore"), "custom\n");
    await writeProjectDir(dir, loadSample("production-line"));
    expect(await readFile(join(dir, ".gitignore"), "utf8")).toBe("custom\n");
  });

  it("fails safely on malformed JSON, wrong shapes and missing files", async () => {
    const dir = await tempDir();
    await expectCode(readProjectDir(dir), "not_found");
    await writeFile(join(dir, "project.json"), "{ not json");
    await expectCode(readProjectDir(dir), "malformed_file");
    await writeFile(join(dir, "project.json"), "[1,2]");
    await expectCode(readProjectDir(dir), "malformed_file");
    await writeFile(join(dir, "project.json"), JSON.stringify({ schemaVersion: 1, name: "x" }));
    const err = await expectCode(readProjectDir(dir), "malformed_file");
    expect(err.issues.length).toBeGreaterThan(0);
  });

  it("refuses a newer schema and never overwrites it", async () => {
    const dir = await tempDir();
    const newer = JSON.stringify({ schemaVersion: 99, name: "future" });
    await writeFile(join(dir, "project.json"), newer);
    await expectCode(readProjectDir(dir), "unsupported_schema");
    const sample = loadSample("warehouse");
    await expectCode(writeProjectDir(dir, sample), "unsupported_schema");
    expect(await readFile(join(dir, "project.json"), "utf8")).toBe(newer);
  });
});

describe("recovery store", () => {
  it("keeps recovery copies in the app data folder, not the project folder", async () => {
    const dir = await tempDir();
    const store = new RecoveryStore(join(await tempDir(), "recovery"));
    const sample = loadSample("warehouse");
    await store.write(dir, { ...sample, revision: 7 });
    expect(await readdir(dir)).toEqual([]);
    expect(store.fileFor(dir)).toMatch(/recovery\/[0-9a-f]{64}\.json$/);
    const recovered = await store.read(dir);
    expect(recovered?.revision).toBe(7);
    expect(canonicalJson(recovered?.project)).toBe(canonicalJson(sample.project));
    await writeFile(store.fileFor(dir), "{}");
    await expectCode(store.read(dir), "malformed_file");
  });

  it("offers a copy only when it is newer than the saved project", async () => {
    const dir = await tempDir();
    const store = new RecoveryStore(join(await tempDir(), "recovery"));
    const sample = loadSample("warehouse");
    await writeProjectDir(dir, sample);
    await store.write(dir, { ...sample, revision: 3 });
    expect((await store.readNewerThanSaved(dir))?.revision).toBe(3);
    // A save after the copy makes it stale: it is dropped, not offered.
    const later = new Date(Date.now() + 60_000);
    await utimes(join(dir, "project.json"), later, later);
    expect(await store.readNewerThanSaved(dir)).toBeNull();
    expect(await store.read(dir)).toBeNull();
  });

  it("resolves the per-OS app data folder, overridable with TORVEL_DATA_DIR", () => {
    const home = "/home/u";
    expect(defaultAppDataDir({ platform: "darwin", home, env: {} })).toBe(
      "/home/u/Library/Application Support/Torvel",
    );
    expect(defaultAppDataDir({ platform: "linux", home, env: {} })).toBe(
      "/home/u/.local/share/Torvel",
    );
    expect(defaultAppDataDir({ platform: "linux", home, env: { XDG_DATA_HOME: "/x" } })).toBe(
      "/x/Torvel",
    );
    expect(defaultAppDataDir({ platform: "win32", home, env: { APPDATA: "C:/A" } })).toMatch(
      /^C:\/A.Torvel$/,
    );
    expect(defaultAppDataDir({ platform: "darwin", home, env: { TORVEL_DATA_DIR: "/data" } })).toBe(
      "/data",
    );
  });
});

describe("migrations", () => {
  it("chains migrations and stamps the new version", () => {
    const m = createMigrator(
      [
        { from: 1, migrate: (r) => ({ ...r, renamed: r.old }) },
        { from: 2, migrate: (r) => ({ ...r, three: true }) },
      ],
      3,
    );
    const out = m.migrate({ schemaVersion: 1, old: "v" }, "p.json");
    expect(out).toEqual({
      raw: { schemaVersion: 3, old: "v", renamed: "v", three: true },
      fromVersion: 1,
      migrated: true,
    });
    expect(() => m.migrate({ schemaVersion: 4 }, "p.json")).toThrow(/newer/);
    expect(() => m.migrate({ schemaVersion: 0 }, "p.json")).toThrow(/older/);
  });

  it("rejects a chain with a gap at construction", () => {
    expect(() => createMigrator([{ from: 1, migrate: (r) => r }], 3)).toThrow(/Missing/);
  });
});

describe("assets", () => {
  it.each([
    "../escape.png",
    "a/../../b.png",
    "/etc/passwd.png",
    ".hidden.png",
    "a\\b.png",
    "C:/x.png",
    "ok/script.html",
    "",
  ])("rejects unsafe path %j", (p) => {
    expect(() => parseAssetPath(p)).toThrow(TorvelError);
  });

  it("imports and reads assets inside the project", async () => {
    const dir = await tempDir();
    const src = join(await tempDir(), "m.glb");
    await writeFile(src, "glb");
    await importAsset(dir, src, parseAssetPath("models/m.glb"));
    expect((await readAsset(dir, parseAssetPath("models/m.glb"))).toString()).toBe("glb");
  });

  it("rejects symlinks that escape the assets folder", async () => {
    const dir = await tempDir();
    const outside = await tempDir();
    await writeProjectDir(dir, loadSample("warehouse"));
    await symlink(outside, join(dir, "assets", "linked"));
    await expectCode(resolveAsset(dir, parseAssetPath("linked/x.png")), "unsafe_path");
  });
});

describe("dynamics.json", () => {
  it("is written only when the project has SD or agent parts, and reads back equal", async () => {
    const plain = await tempDir();
    await writeProjectDir(plain, loadSample("warehouse"));
    expect(await readdir(plain)).not.toContain("dynamics.json");
    expect((await readProjectDir(plain)).dynamics.model.couplings).toEqual([]);

    const mixed = await tempDir();
    const sample = loadSample("demand-line");
    await writeProjectDir(mixed, sample);
    expect(await readdir(mixed)).toContain("dynamics.json");
    expect((await readProjectDir(mixed)).dynamics).toEqual(sample.dynamics);
  });

  it("travels with recovery copies, and older copies without it read as empty", async () => {
    const dir = await tempDir();
    const store = new RecoveryStore(join(await tempDir(), "recovery"));
    const sample = loadSample("demand-line");
    await store.write(dir, { ...sample, revision: 3 });
    expect((await store.read(dir))?.dynamics).toEqual(sample.dynamics);
    const file = store.fileFor(dir);
    const old = JSON.parse(await readFile(file, "utf8")) as Record<string, unknown>;
    delete old.dynamics;
    await writeFile(file, JSON.stringify(old));
    expect((await store.read(dir))?.dynamics.model.sd).toBeUndefined();
  });

  it("refuses a dynamics file from a newer schema", async () => {
    const dir = await tempDir();
    await writeProjectDir(dir, loadSample("warehouse"));
    await writeFile(join(dir, "dynamics.json"), JSON.stringify({ schemaVersion: 2 }));
    await expectCode(readProjectDir(dir), "unsupported_schema");
  });
});
