import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = new URL("../../", import.meta.url).pathname;

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? sources(path) : path.endsWith(".ts") ? [path] : [];
  });
}

/**
 * Engine, model and contracts must stay deterministic and portable (browser,
 * worker, Node): no ambient randomness, clocks, Node APIs or logging.
 */
const FORBIDDEN: readonly [RegExp, string][] = [
  [/Math\.random/, "use a seeded Pcg32 substream"],
  [/Date\.now|new Date\(|performance\.now/, "simulation code must not read wall-clock time"],
  [/from "node:|require\(/, "no Node-only imports"],
  [/\bprocess\./, "no process globals"],
  [/console\./, "no logging from library code"],
  [/\bTODO\b|\bFIXME\b/, "fix it or file an issue"],
];

describe.each(["contracts", "engine", "model"])("@unbuilt/%s boundaries", (pkg) => {
  const files = sources(join(root, pkg, "src"));

  it("has sources", () => {
    expect(files.length).toBeGreaterThan(0);
  });

  it.each(FORBIDDEN)("does not use %s", (pattern, why) => {
    const offenders = files.filter((f) => pattern.test(readFileSync(f, "utf8")));
    expect(offenders, why).toEqual([]);
  });

  it("depends only on lower layers", () => {
    const allowed: Record<string, readonly string[]> = {
      contracts: ["zod"],
      engine: ["@unbuilt/contracts"],
      model: ["@unbuilt/contracts", "@unbuilt/engine", "zod"],
    };
    for (const f of files) {
      const imports = [...readFileSync(f, "utf8").matchAll(/from "([^".][^"]*)"/g)].map(
        (m) => m[1],
      );
      for (const i of imports) expect(allowed[pkg], `${f} imports ${i}`).toContain(i);
    }
  });
});
