import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { err, ok, session } from "./helpers.ts";

const SAMPLE = fileURLToPath(new URL("../../fixtures/samples/production-line", import.meta.url));
const projectJson = () => readFileSync(join(SAMPLE, "project.json"), "utf8");

describe("bundled samples on disk", () => {
  // Regression: README serves packages/fixtures/samples/production-line as a project, so an edit
  // in the app saved into the fixture every test reads, and the action matrix flaked while it was
  // changed. Opened by path, a bundled sample is an unsaved copy, and nothing saves into it.
  it("opens a bundled sample by path as an unsaved copy", async () => {
    const s = session({ fileRoots: [SAMPLE] });
    const opened = await ok<{ dir: string | null }>(s, "project.open", { path: SAMPLE });
    expect(opened.dir).toBeNull();
    const before = projectJson();
    await ok(s, "model.apply", {
      ops: [{ op: "update_object", id: "src_raw", changes: { name: "Edited" } }],
      expectedRevision: s.revision,
    });
    expect((await err(s, "project.save", {})).code).toBe("invalid_input");
    expect(projectJson()).toBe(before);
  });

  it("refuses to save into a bundled sample", async () => {
    const s = session({ fileRoots: [SAMPLE, tmpdir()] });
    await ok(s, "sample.open", { name: "production-line" });
    // Inside the samples, so a regression writes a folder this test removes, not the fixture.
    const inside = join(SAMPLE, "save-as-test");
    try {
      const e = await err(s, "project.save", { path: inside });
      expect(e.code).toBe("unsafe_path");
      expect(e.message).toMatch(/bundled sample/);
    } finally {
      rmSync(inside, { recursive: true, force: true });
    }
    // Anywhere else is fine.
    await ok(s, "project.save", { path: mkdtempSync(join(tmpdir(), "torvel-copy-")) });
  });
});
