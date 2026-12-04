import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { OBJECT_FAMILY_KINDS } from "@torvel/contracts";
import { describe, expect, it } from "vitest";

// Each object family is one file (or folder) per layer, assembled by that layer's index. Tables
// typed over every kind make a missing handler a compile error; this test catches the other
// half: a family file the index does not import, or a family missing from a layer.
const packages = join(import.meta.dirname, "..", "..");
const FAMILIES = OBJECT_FAMILY_KINDS.map((f) => f.family);

const LAYERS = [
  { dir: "contracts/src/objects", shared: ["common", "index"], folders: false },
  { dir: "model/src/compile", shared: ["context", "index"], folders: false },
  { dir: "model/src/validate", shared: ["shared", "index"], folders: false },
  { dir: "engine/src/nodes", shared: [], folders: true },
] as const;

describe.each(LAYERS)("$dir", ({ dir, shared, folders }) => {
  const root = join(packages, dir);
  const entries = readdirSync(root, { withFileTypes: true });
  const families = folders
    ? entries.filter((e) => e.isDirectory()).map((e) => e.name)
    : entries
        .filter((e) => e.isFile() && e.name.endsWith(".ts"))
        .map((e) => e.name.slice(0, -3))
        .filter((name) => !(shared as readonly string[]).includes(name));
  const index = readFileSync(join(root, "index.ts"), "utf8");

  it("has one file or folder per object family", () => {
    expect(families.sort()).toEqual([...FAMILIES].sort());
  });

  it.each(FAMILIES)("imports the %s family in its index", (family) => {
    const path = folders ? `./${family}/index.ts` : `./${family}.ts`;
    expect(index).toContain(`from "${path}"`);
  });
});
