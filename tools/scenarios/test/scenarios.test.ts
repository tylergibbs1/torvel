import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { addedPending, judge, Pending, parseScenario, runScenario } from "../src/index.ts";

const ROOT = join(import.meta.dirname, "..");
const DIR = join(ROOT, "scenarios");
const PENDING_FILE = "tools/scenarios/pending.json";

const scenarios = readdirSync(DIR)
  .filter((f) => f.endsWith(".json"))
  .sort()
  .map((f) => parseScenario(JSON.parse(readFileSync(join(DIR, f), "utf8")), f));
const pending = Pending.parse(JSON.parse(readFileSync(join(ROOT, "pending.json"), "utf8")));

/** pending.json as last committed, or null before it was ever committed. */
function committedPending(): Pending | null {
  try {
    const text = execFileSync("git", ["show", `HEAD:${PENDING_FILE}`], {
      cwd: ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    return Pending.parse(JSON.parse(text));
  } catch {
    return null;
  }
}

describe("scenarios", () => {
  it.each(scenarios.map((s) => [s.name, s] as const))("%s", async (name, scenario) => {
    const outcome = judge(await runScenario(scenario), pending[name] ?? null);
    if (outcome.kind === "unexpected-pass") {
      expect.fail(
        `${name} passes but pending.json still lists it ("${outcome.why}"): remove the entry`,
      );
    }
    expect(outcome.kind === "fail" ? outcome.reasons : []).toEqual([]);
  });

  it("pending.json names only scenarios that exist", () => {
    const names = new Set(scenarios.map((s) => s.name));
    expect(Object.keys(pending).filter((n) => !names.has(n))).toEqual([]);
  });

  it("pending.json only shrinks: a new scenario must pass when it lands", () => {
    const before = committedPending();
    if (before === null) return;
    expect(addedPending(before, pending)).toEqual([]);
  });
});
