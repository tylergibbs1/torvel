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
const files = ["three", "layout", "movement"].flatMap((d) =>
  readdirSync(join(root, d))
    .filter((f) => /\.tsx?$/.test(f))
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

  // The renderer works out an instanced mesh's bounds once, on its first frame, and culls against
  // them from then on. Vehicles placed after a first frame with no trucks were never drawn, so a
  // write to the instance matrices recomputes the bounds, or the file's meshes skip culling.
  it("recompute their bounds whenever they move instances", () => {
    const offenders: string[] = [];
    for (const file of files) {
      const text = readFileSync(file, "utf8");
      const meshes = text.match(/<instancedMesh\b/g)?.length ?? 0;
      const unculled = text.match(/frustumCulled=\{false\}/g)?.length ?? 0;
      if (meshes > 0 && unculled === meshes) continue;
      for (const m of text.matchAll(/instanceMatrix\.needsUpdate = true;/g)) {
        const after = text.slice(m.index, m.index + 240);
        if (!after.includes("computeBoundingSphere()"))
          offenders.push(`${file}:${text.slice(0, m.index).split("\n").length}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
