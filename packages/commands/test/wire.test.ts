import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/** Runtime (non-type) imports of a module, comments stripped. */
function runtimeImports(file: string): string[] {
  const code = readFileSync(file, "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
  return [...code.matchAll(/^(?:import|export)\s+(?!type\s)[^;]*?from\s+"([^"]+)"/gm)].map(
    (m) => m[1] ?? "",
  );
}

describe("@unbuilt/commands/wire", () => {
  it("is browser-safe: its runtime import graph reaches only contracts, zod and its own modules", () => {
    const seen = new Set<string>();
    const outside = new Set<string>();
    const visit = (file: string) => {
      if (seen.has(file)) return;
      seen.add(file);
      for (const spec of runtimeImports(file)) {
        if (spec.startsWith(".")) visit(join(dirname(file), spec));
        else outside.add(spec);
      }
    };
    visit(fileURLToPath(new URL("../src/wire.ts", import.meta.url)));
    expect([...outside].sort()).toEqual(["@unbuilt/contracts", "zod"]);
  });
});
