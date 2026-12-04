/**
 * Guards against implicit state machines (docs/audits/implicit-state.md), the part a lint rule
 * cannot see: a component holding an in-flight flag beside another flag or outcome in separate
 * useState calls (`busy` + `error`). Impossible pairs become representable and a second click
 * slips through. Hold one union instead (`Issue` in apps/web/src/workspace/agent/AgentAccessPanel.tsx).
 *
 * Inline status sets (`status === "running" || status === "paused"`) are the Biome rule
 * lint/no-inline-status-set.grit.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "../../..");

const IN_FLIGHT =
  /^(busy|loading|pending|saving|submitting|creating|deciding|inFlight|is[A-Z]\w*)$/;
const OUTCOME = /^(error|failed|failure|result|done|saved|success|issued|\w+Error)$/;

/** True when a component file keeps a flag cluster in separate useState calls. */
function flagCluster(source: string): boolean {
  const names = [...source.matchAll(/const \[(\w+), set\w*\] = useState\b/g)].map(
    (m) => m[1] ?? "",
  );
  const flags = names.filter((n) => IN_FLIGHT.test(n)).length;
  const outcomes = names.filter((n) => OUTCOME.test(n)).length;
  return flags >= 2 || (flags >= 1 && outcomes >= 1);
}

function components(): string[] {
  const roots = ["apps", "packages"].flatMap((group) =>
    readdirSync(join(ROOT, group)).map((name) => join(ROOT, group, name, "src")),
  );
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, e.name);
      if (e.isDirectory()) {
        if (e.name !== "node_modules" && e.name !== "dist") walk(path);
      } else if (e.name.endsWith(".tsx")) out.push(path);
    }
  };
  for (const root of roots.filter((r) => existsSync(r))) walk(root);
  return out;
}

describe("implicit state guard", () => {
  it("fires on its probes", () => {
    const form = (a: string, b: string) =>
      `const [${a}, setA] = useState(false);\nconst [${b}, setB] = useState(null);`;
    expect(flagCluster(form("busy", "error"))).toBe(true);
    expect(flagCluster(form("saving", "isDirty"))).toBe(true);
    expect(flagCluster(form("open", "query"))).toBe(false);
  });

  it("finds no component that keeps a flag cluster in separate useState calls", () => {
    const found = components()
      .filter((path) => flagCluster(readFileSync(path, "utf8")))
      .map((path) => relative(ROOT, path));
    expect(found, "hold one union instead of an in-flight flag beside another").toEqual([]);
  });
});
