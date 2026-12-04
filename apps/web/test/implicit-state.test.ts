/**
 * Guards against implicit state machines (docs/audits/implicit-state.md).
 *
 * 1. Status sets written inline: `status === "running" || status === "paused"`. Each copy of a
 *    set like "live" drifts from the others (one left out "starting", so Step restarted a run
 *    that was still starting). Name the set once, as an exhaustive table over the status union
 *    (`LIVE` in apps/web/src/state/run-phase.ts, `IN_FLIGHT` in experiments/progress.ts), and ask it.
 * 2. A component holding an in-flight flag beside another flag or outcome in separate useState
 *    calls (`busy` + `error`): impossible pairs become representable and a second click slips
 *    through. Hold one union instead (`Issue` in apps/web/src/workspace/agent/AgentAccessPanel.tsx).
 *
 * Escape hatch: a machine module, named `*-phase.ts`, `*-state.ts` or `*-machine.ts`, may compare
 * statuses directly; it is where the transition function and its predicates live. QUEUED lists
 * files that still break a rule and are scheduled in the audit; it may only shrink, and an entry
 * that no longer breaks its rule fails until it is removed.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "../../..");

type Rule = "status-set" | "flag-cluster";

const QUEUED: Readonly<Record<string, Rule>> = {
  "apps/web/src/data/server/server-source.ts": "status-set",
  "apps/web/src/data/source.ts": "status-set",
  "apps/web/src/workspace/commands.tsx": "status-set",
  "apps/web/src/workspace/experiments/ExperimentsView.tsx": "status-set",
  "apps/web/src/workspace/dock/RunStatus.tsx": "status-set",
  "apps/web/src/workspace/process/ProcessCanvas.tsx": "status-set",
  "apps/web/src/workspace/task-notices.ts": "status-set",
  "apps/web/src/workspace/timeline/Timeline.tsx": "status-set",
  "apps/web/src/workspace/timeline/timeline-store.ts": "status-set",
};

const MACHINE_MODULE = /-(phase|state|machine)\.tsx?$/;

/** Source without comments, so prose about the pattern does not trip it. */
const code = (source: string): string =>
  source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");

const STATUS_SET =
  /\bstatus\s*[!=]==\s*"[^"\n]*"\s*(\|\||&&)\s*\(?\s*[\w$.?]*\bstatus\s*[!=]==\s*"/;

const IN_FLIGHT =
  /^(busy|loading|pending|saving|submitting|creating|deciding|inFlight|is[A-Z]\w*)$/;
const OUTCOME = /^(error|failed|failure|result|done|saved|success|issued|\w+Error)$/;

/** The rules `source` breaks. */
function implicitState(file: string, source: string): Rule[] {
  const body = code(source);
  const broken: Rule[] = [];
  if (!MACHINE_MODULE.test(file) && STATUS_SET.test(body)) broken.push("status-set");
  if (file.endsWith(".tsx")) {
    const names = [...body.matchAll(/const \[(\w+), set\w*\] = useState\b/g)].map(
      (m) => m[1] ?? "",
    );
    const flags = names.filter((n) => IN_FLIGHT.test(n)).length;
    const outcomes = names.filter((n) => OUTCOME.test(n)).length;
    if (flags >= 2 || (flags >= 1 && outcomes >= 1)) broken.push("flag-cluster");
  }
  return broken;
}

function sources(): string[] {
  const roots = ["apps", "packages"].flatMap((group) =>
    readdirSync(join(ROOT, group)).map((name) => join(ROOT, group, name, "src")),
  );
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, e.name);
      if (e.isDirectory()) {
        if (e.name !== "node_modules" && e.name !== "dist") walk(path);
      } else if (/\.tsx?$/.test(e.name) && !e.name.endsWith(".d.ts")) out.push(path);
    }
  };
  for (const root of roots.filter((r) => existsSync(r))) walk(root);
  return out;
}

describe("implicit state guard", () => {
  it("fires on its probes and stays quiet on a machine module and prose", () => {
    expect(
      implicitState("a.ts", 'const live = s.status === "running" || s.status === "paused";'),
    ).toEqual(["status-set"]);
    expect(implicitState("a.ts", 'if (status !== "done" &&\n  status !== "failed") go();')).toEqual(
      ["status-set"],
    );
    expect(implicitState("run-phase.ts", 'x = status === "a" || status === "b";')).toEqual([]);
    expect(implicitState("a.ts", '// status === "a" || status === "b"')).toEqual([]);
    expect(implicitState("a.ts", 'x = status === "a" || other.ready;')).toEqual([]);
    const form = (a: string, b: string) =>
      `const [${a}, setA] = useState(false);\nconst [${b}, setB] = useState(null);`;
    expect(implicitState("F.tsx", form("busy", "error"))).toEqual(["flag-cluster"]);
    expect(implicitState("F.tsx", form("saving", "isDirty"))).toEqual(["flag-cluster"]);
    expect(implicitState("F.tsx", form("open", "query"))).toEqual([]);
  });

  it("finds no new implicit state machines, and every queued one still needs its fix", () => {
    const found = new Map<string, Rule[]>();
    for (const path of sources()) {
      const file = relative(ROOT, path);
      const broken = implicitState(file, readFileSync(path, "utf8"));
      if (broken.length > 0) found.set(file, broken);
    }
    const fresh = [...found].flatMap(([file, rules]) =>
      rules.filter((r) => QUEUED[file] !== r).map((r) => `${file}: ${r}`),
    );
    const stale = Object.entries(QUEUED)
      .filter(([file, rule]) => !found.get(file)?.includes(rule))
      .map(([file, rule]) => `${file}: ${rule}`);
    expect(fresh, "new implicit state: name the set or hold one union").toEqual([]);
    expect(stale, "fixed: remove these from QUEUED").toEqual([]);
  });
});
