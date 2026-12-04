import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// A module imported inside a test is transformed and evaluated inside that test's 5 s budget.
// On a loaded machine that alone timed tests out in full runs while they passed alone. Import at
// the top of the file; only a test that re-runs a module after `vi.resetModules()` may import late.
const DIR = import.meta.dirname;

describe("test files", () => {
  it("import modules at the top, not inside a test", () => {
    const offenders = readdirSync(DIR)
      .filter((f) => /\.test\.tsx?$/.test(f))
      .filter((f) => {
        const text = readFileSync(join(DIR, f), "utf8");
        return /await import\(/.test(text) && !text.includes("vi.resetModules()");
      });
    expect(offenders).toEqual([]);
  });
});
