import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import type { AgentAccess } from "../src/data/source.ts";
import type { AgentActivity, DiffRow } from "../src/data/types.ts";
import {
  groupActivity,
  rowSummary,
  TRANSACTION_GAP_MS,
} from "../src/workspace/agent/activity-summary.ts";
import { agentChip, undoAll } from "../src/workspace/agent/agent-actions.ts";
import {
  approvalTitle,
  approvalToasts,
  newConflicts,
} from "../src/workspace/agent/approval-toasts.tsx";
import { pendingApprovals, pendingBlockIds } from "../src/workspace/agent/pending.ts";

const row = (objectId: string): DiffRow => ({
  objectId,
  object: "Assembly",
  subject: "block",
  change: "changed",
  field: "Servers",
  before: "2",
  after: "3",
});

const act = (over: Partial<AgentActivity> & Pick<AgentActivity, "id">): AgentActivity => ({
  time: "10:00:00",
  at: 0,
  agent: "claude",
  command: "model.inspect",
  scope: "read",
  summary: "",
  diff: [],
  status: "applied",
  revision: null,
  simTime: null,
  approvalId: null,
  ...over,
});
const write = (id: string, at: number, revision: number, over: Partial<AgentActivity> = {}) =>
  act({
    id,
    at,
    command: "model.apply",
    scope: "write",
    diff: [row("proc_assembly")],
    revision,
    ...over,
  });

describe("agent activity transactions", () => {
  // Newest first, as the feed holds it.
  const feed = [
    act({ id: "r3", at: 100_000 }),
    write("w2", 95_000, 3),
    act({ id: "r2", at: 90_000 }),
    write("w1", 60_000, 2),
    act({ id: "r1", at: 55_000 }),
  ];

  it("ends a transaction at each model edit, so each row holds at most one revision", () => {
    const groups = groupActivity(feed);
    expect(groups.map((g) => (g.kind === "settled" ? g.items.map((a) => a.id) : [g.id]))).toEqual([
      ["r3"],
      ["w2", "r2"],
      ["w1", "r1"],
    ]);
  });

  it("Undo on a row reverts only that transaction", async () => {
    const reverted: number[] = [];
    const agents = { revert: async (r: number) => void reverted.push(r) } as unknown as AgentAccess;
    const [, second] = groupActivity(feed);
    if (second?.kind !== "settled") throw new Error("no row");
    await undoAll(agents, second.items)?.run();
    expect(reverted).toEqual([3]);
  });

  it("splits reads that are far apart in time", () => {
    const groups = groupActivity([
      act({ id: "b", at: TRANSACTION_GAP_MS + 1 }),
      act({ id: "a", at: 0 }),
    ]);
    expect(groups).toHaveLength(2);
  });

  it("puts approvals waiting on the user first, before newer settled rows", () => {
    const groups = groupActivity([
      act({ id: "new", at: 10 }),
      write("p", 5, 0, { status: "proposed", revision: null }),
    ]);
    expect(groups.map((g) => g.kind)).toEqual(["pending", "settled"]);
  });

  it("gives an out-of-date change a badge and says what to do next", () => {
    const [group] = groupActivity([write("c", 0, 0, { status: "conflict", revision: null })]);
    if (group === undefined) throw new Error("no row");
    const s = rowSummary(group);
    expect(s.badge?.label).toBe("agentFeed.status.conflict");
    expect(s.hint).toBe("agentFeed.conflictHint");
  });

  it("says a rejection once: the badge, or the summary, never both", () => {
    const [group] = groupActivity([act({ id: "x", scope: "write", status: "rejected" })]);
    if (group === undefined) throw new Error("no row");
    const s = rowSummary(group);
    expect(s.badge).toBeNull();
    expect(s.text).toBe("1 change rejected by you");
  });
});

describe("one count of waiting approvals for every surface", () => {
  const feed = [
    write("a2", 3, 0, { status: "proposed", revision: null }),
    write("a1", 2, 0, { status: "proposed", revision: null }),
    write("b1", 1, 0, {
      status: "proposed",
      revision: null,
      agent: "codex",
      diff: [row("proc_cutting")],
    }),
    write("done", 0, 2),
  ];

  it("chip, strip, bar and toasts agree", () => {
    const pending = pendingApprovals(feed);
    expect(pending.count).toBe(3);
    expect(agentChip({} as AgentAccess, [], feed)).toBe("3 changes waiting");
    const toasts = approvalToasts(feed, false);
    expect(toasts.reduce((n, x) => n + x.ids.length, 0)).toBe(pending.count);
    // Two identical proposals from claude still count as two decisions.
    const claude = toasts.find((x) => x.agent === "claude");
    if (claude === undefined) throw new Error("no toast");
    expect(approvalTitle(claude)).toBe("claude wants 2 changes");
  });

  it("names the blocks a pending proposal would change, for the canvas marker", () => {
    expect([...pendingBlockIds(feed)].sort()).toEqual(["proc_assembly", "proc_cutting"]);
  });

  it("is the only place that decides what is waiting", () => {
    // Every other filter on "proposed" is how the toast said 2 while the chip said 3.
    const root = join(import.meta.dirname, "../src");
    const allowed = new Set([
      "workspace/agent/pending.ts",
      "data/server/activity.ts",
      "data/types.ts",
    ]);
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (/\.tsx?$/.test(name) && !allowed.has(relative(root, path))) {
          if (/status\s*[!=]==\s*"proposed"/.test(readFileSync(path, "utf8")))
            offenders.push(relative(root, path));
        }
      }
    };
    walk(root);
    expect(offenders).toEqual([]);
  });
});

describe("out-of-date feedback", () => {
  it("announces a conflict once, when it arrives, never the history that was already there", () => {
    const next = newConflicts();
    const old = write("old", 0, 0, { status: "conflict", revision: null });
    expect(next([old])).toEqual([]);
    const fresh = write("new", 1, 0, { status: "conflict", revision: null });
    expect(next([fresh, old]).map((a) => a.id)).toEqual(["new"]);
    expect(next([fresh, old])).toEqual([]);
  });
});

describe("canvas marker contract", () => {
  it("app.css draws data-agent-pending, as UI-ARCHITECTURE §10.3 promises the canvases", () => {
    const css = readFileSync(join(import.meta.dirname, "../src/app.css"), "utf8");
    expect(css).toMatch(/\[data-agent-pending\]\s*\{[^}]*dashed var\(--warning\)/);
  });
});
