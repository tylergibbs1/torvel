import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * R3F rebuilds an object whenever its `args` change. An instanced mesh rebuilt that way loses the
 * instance matrices its effects wrote, so every instance collapses to the origin: switching the
 * theme once hid every batched machine in 3D. Materials therefore go in the `material` prop
 * (swapped in place); `args` holds only the geometry and the count, which the key already tracks.
 */
const root = join(import.meta.dirname, "../src/workspace");
const files = ["three", "layout"].flatMap((d) =>
  readdirSync(join(root, d))
    .filter((f) => f.endsWith(".tsx"))
    .map((f) => join(root, d, f)),
);

describe("instanced meshes", () => {
  it("never pass a material through args", () => {
    const offenders: string[] = [];
    for (const file of files) {
      const text = readFileSync(file, "utf8");
      for (const m of text.matchAll(/<instancedMesh\b[\s\S]*?args=\{\[([\s\S]*?)\]\}/g)) {
        const second = (m[1] ?? "").split(",")[1]?.trim();
        if (second !== "undefined") offenders.push(`${file}: ${second}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
