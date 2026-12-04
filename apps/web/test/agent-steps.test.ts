import { describe, expect, it } from "vitest";
import { fromAudit } from "../src/data/server/activity.ts";
import type { AgentAccess } from "../src/data/source.ts";
import type { AgentActivity, DiffRow, ExperimentProgress } from "../src/data/types.ts";
import {
  askQuestion,
  groupActivity,
  isWorking,
  rowTitle,
  stepsOf,
  TRANSACTION_GAP_MS,
} from "../src/workspace/agent/activity-summary.ts";
import { approvalChoices, approvalToasts } from "../src/workspace/agent/approval-toasts.tsx";
import {
  agentNotices,
  experimentInView,
  experimentNotice,
  LONG_RUN_MS,
  runNotice,
} from "../src/workspace/task-notices.ts";

const row = (objectId: string, change: DiffRow["change"] = "changed"): DiffRow =>
  change === "changed"
    ? {
        objectId,
        object: objectId,
        subject: "block",
        change,
        field: "Servers",
        before: "2",
        after: "3",
      }
    : {
        objectId,
        object: objectId,
        subject: "block",
        change,
        field: null,
        before: "",
        after: "",
        contents: [],
      };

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
const edit = (id: string, at: number, over: Partial<AgentActivity> = {}) =>
  act({
    id,
    at,
    command: "model.apply",
    scope: "write",
    diff: [row("a"), row("b"), row("c")],
    revision: 2,
    ...over,
  });

describe("a transaction folds its tool calls into one line", () => {
  const feed = [
    edit("w", 30),
    act({ id: "r3", at: 20 }),
    act({ id: "r2", at: 10 }),
    act({ id: "r1", at: 0 }),
  ];
  const [group] = groupActivity(feed);
  if (group === undefined) throw new Error("no row");

  it("says what the transaction did and how many steps it took", () => {
    expect(rowTitle(group)).toBe("Changed 3 blocks · Read the model 3 times · 4 steps");
  });

  it("opens to each step, oldest first, with its outcome", () => {
    const steps = stepsOf(group);
    expect(steps.map((s) => s.item.id)).toEqual(["r1", "r2", "r3", "w"]);
    expect(steps.map((s) => s.outcome)).toEqual(["finished", "finished", "finished", "finished"]);
    expect(steps[3]?.label).toBe("Changed 3 blocks");
  });

  it("marks a step that did not apply with its own shape, not colour", () => {
    const [failed] = groupActivity([edit("f", 0, { status: "failed", revision: null })]);
    const [rejected] = groupActivity([edit("x", 0, { status: "rejected", revision: null })]);
    if (failed === undefined || rejected === undefined) throw new Error("no row");
    expect(stepsOf(failed)[0]?.outcome).toBe("failed");
    expect(stepsOf(rejected)[0]?.outcome).toBe("stopped");
  });

  it("a one-step row says no step count", () => {
    const [one] = groupActivity([edit("w", 0)]);
    if (one === undefined) throw new Error("no row");
    expect(rowTitle(one)).toBe("Changed 3 blocks");
  });
});

describe("the agent is still working", () => {
  it("while its newest transaction has no edit yet and it acted within the gap", () => {
    const [open] = groupActivity([act({ id: "r", at: 1_000 })]);
    if (open === undefined) throw new Error("no row");
    expect(isWorking(open, 2_000)).toBe(true);
    expect(isWorking(open, 1_000 + TRANSACTION_GAP_MS)).toBe(false);
  });

  it("never once the transaction closed with an edit, or while waiting on the user", () => {
    const [closed] = groupActivity([edit("w", 1_000)]);
    const [waiting] = groupActivity([edit("p", 1_000, { status: "proposed", revision: null })]);
    if (closed === undefined || waiting === undefined) throw new Error("no row");
    expect(isWorking(closed, 1_001)).toBe(false);
    expect(isWorking(waiting, 1_001)).toBe(false);
  });
});

describe("an approval is a question with its choices", () => {
  const proposed = edit("p", 0, { status: "proposed", revision: null, diff: [row("a")] });

  it("asks in the agent's name what it wants to do", () => {
    const [group] = groupActivity([proposed]);
    if (group === undefined) throw new Error("no row");
    expect(askQuestion(group)).toBe("claude wants to change 1 block");
  });

  it("offers Accept, Reject and Review in the toast; Accept goes through the presence-gated decide", async () => {
    const calls: [readonly string[], string][] = [];
    const agents = {
      decide: async (ids: readonly string[], d: string) => void calls.push([ids, d]),
    } as unknown as AgentAccess;
    const [toast] = approvalToasts(
      [edit("p2", 1, { status: "proposed", revision: null }), proposed],
      false,
    );
    if (toast === undefined) throw new Error("no toast");
    let reviewed = false;
    const choices = approvalChoices(
      agents,
      toast,
      () => {
        reviewed = true;
      },
      () => {},
    );
    expect(choices.map((c) => c.label)).toEqual(["Accept all", "Reject all", "Review"]);
    choices[0]?.onSelect();
    choices[2]?.onSelect();
    await Promise.resolve();
    expect(calls).toEqual([[["p", "p2"], "accept"]]);
    expect(reviewed).toBe(true);
  });
});

describe("background completion notices", () => {
  const base = { startedAt: 0, finishedAt: 72_000, completed: 24, total: 24, failed: 0 };
  const running = { ...base, status: "running", workers: 4 } as unknown as ExperimentProgress;

  it("says an experiment finished, how long it took, and offers its results", () => {
    const n = experimentNotice(running, {
      ...base,
      status: "completed",
    } as unknown as ExperimentProgress);
    expect(n?.outcome).toBe("finished");
    expect(n?.title).toBe("Experiment finished");
    expect(n?.note).toBe("24 replications in 1 min 12 s");
    expect(n?.action).toBe("results");
  });

  // The bug: "Experiment finished · Open results" popped up over Results itself.
  it("raises no experiment notice where the outcome is already on screen", () => {
    expect(experimentInView("results")).toBe(true);
    expect(experimentInView("experiments")).toBe(true);
    expect(experimentInView("process")).toBe(false);
  });

  it("says a failure with its own shape and no results to open", () => {
    const n = experimentNotice(running, {
      ...base,
      status: "failed",
      message: "boom",
    } as unknown as ExperimentProgress);
    expect(n?.outcome).toBe("failed");
    expect(n?.action).toBe("experiment");
  });

  it("stays quiet when nothing ended, or when the page first loads on an old result", () => {
    expect(experimentNotice(running, running)).toBeNull();
    const done = { ...base, status: "completed" } as unknown as ExperimentProgress;
    expect(experimentNotice({ status: "idle" }, done)).toBeNull();
  });

  it("announces only long runs that ended on their own", () => {
    expect(runNotice("running", "completed", LONG_RUN_MS)?.outcome).toBe("finished");
    expect(runNotice("running", "failed", LONG_RUN_MS)?.outcome).toBe("failed");
    expect(runNotice("running", "completed", LONG_RUN_MS - 1)).toBeNull();
    // The user stopped it: they already know.
    expect(runNotice("running", "cancelled", LONG_RUN_MS)).toBeNull();
  });

  it("announces an agent's edit that applied without asking, once, never one that waited for approval", () => {
    const next = agentNotices();
    expect(next([edit("old", 0)])).toEqual([]);
    const asked = edit("appr_1", 1, { agent: "codex", status: "proposed", revision: null });
    expect(next([asked, edit("old", 0)])).toEqual([]);
    // The applied entry names the approval it waited for; its diff may differ from the preview.
    const accepted = edit("audit_9", 2, {
      agent: "codex",
      approvalId: "appr_1",
      diff: [row("a")],
      revision: 3,
    });
    // One that settled before this client ever saw it waiting is still the user's decision.
    const unseen = edit("audit_10", 3, { agent: "codex", approvalId: "appr_2", revision: 4 });
    const direct = edit("direct", 4);
    const notices = next([direct, unseen, accepted, edit("old", 0)]);
    expect(notices.map((n) => [n.agent, n.title, n.note])).toEqual([
      ["claude", "claude changed 3 blocks", undefined],
    ]);
    // A later edit identical to an approved one, made without asking, is news again.
    const again = edit("again", 5, { agent: "codex", diff: [row("a")] });
    expect(next([again, direct, unseen, accepted, edit("old", 0)]).map((n) => n.agent)).toEqual([
      "codex",
    ]);
    expect(next([again, direct, unseen, accepted, edit("old", 0)])).toEqual([]);
  });

  it("carries the approval id from the log entry into the activity row", () => {
    const entry = {
      seq: 9,
      at: "2026-12-03T10:00:00.000Z",
      actor: "mcp:codex",
      command: "model.apply",
      scope: "write" as const,
      input: "{}",
      ok: true,
      errorCode: null,
      revisionBefore: 2,
      revisionAfter: 3,
      diff: null,
      simTimeMs: null,
    };
    expect(fromAudit({ ...entry, approvalId: "appr_1" }).approvalId).toBe("appr_1");
    expect(fromAudit(entry).approvalId).toBeNull();
  });
});
