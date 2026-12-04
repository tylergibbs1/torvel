import {
  canonicalJson,
  Dashboard,
  Dataset,
  Layout,
  Project,
  Statistic,
  Table,
  ViewerParameter,
} from "@torvel/contracts";
import { loadSample } from "@torvel/fixtures";
import { describe, expect, it } from "vitest";
import { DIFF_COLLECTIONS } from "../src/diff.ts";
import { describeDiff, diffProjects, type SemanticDiff } from "../src/index.ts";
import { AGENT, err, GUI, nextEvent, ok, session } from "./helpers.ts";

const docText = (s: ReturnType<typeof session>) => canonicalJson(s.requireDoc().files);

async function sample() {
  const s = session();
  await ok(s, "sample.open", { name: "production-line" });
  return s;
}

const RATES = Table.parse({
  id: "rates",
  name: "Rates",
  columns: [{ name: "per_hour", type: "number" }],
  rows: [[60], [240]],
});

describe("transactions", () => {
  it("count a change to a table alone as a change (it was dropped as 'nothing changed')", () => {
    const files = loadSample("production-line");
    const withTable = {
      ...files,
      project: { ...files.project, model: { ...files.project.model, tables: [RATES] } },
    };
    expect(diffProjects(files, withTable).entries).toMatchObject([
      { collection: "tables", id: "rates", change: "added" },
    ]);
  });

  it("undo/redo restore the exact semantic model", async () => {
    const s = await sample();
    const states = [docText(s)];
    const edits = [
      [{ op: "set_parameter", objectId: "proc_assembly", path: ["capacity"], value: 3 }],
      [
        {
          op: "add_object",
          object: { id: "q_extra", name: "Extra", kind: "buffer", capacity: { kind: "unbounded" } },
        },
        {
          op: "set_layout",
          objectId: "q_extra",
          placement: { x: 1, y: 2, size: { width: 1, depth: 1, height: 1 } },
        },
      ],
      [{ op: "remove_object", id: "q_buffer" }],
    ];
    for (const ops of edits) {
      await ok(s, "model.apply", { ops, expectedRevision: s.revision });
      states.push(docText(s));
    }
    for (let i = states.length - 2; i >= 0; i--) {
      await ok(s, "history.undo", { expectedRevision: s.revision });
      expect(docText(s)).toBe(states[i]);
    }
    expect((await err(s, "history.undo", { expectedRevision: s.revision })).code).toBe(
      "command_disabled",
    );
    for (let i = 1; i < states.length; i++) {
      await ok(s, "history.redo", { expectedRevision: s.revision });
      expect(docText(s)).toBe(states[i]);
    }
  });

  it("rejects a stale expectedRevision with conflict and changes nothing", async () => {
    const s = await sample();
    const before = docText(s);
    const stale = s.revision;
    await ok(s, "model.apply", {
      expectedRevision: stale,
      ops: [{ op: "set_parameter", objectId: "proc_assembly", path: ["capacity"], value: 5 }],
    });
    const after = docText(s);
    const e = await err(s, "model.apply", {
      expectedRevision: stale,
      ops: [{ op: "remove_object", id: "q_buffer" }],
    });
    expect(e.code).toBe("conflict");
    expect(docText(s)).toBe(after);
    expect(after).not.toBe(before);
  });

  it("applies a batch atomically: one bad op leaves the model untouched", async () => {
    const s = await sample();
    const before = docText(s);
    const rev = s.revision;
    const e = await err(s, "model.apply", {
      expectedRevision: rev,
      ops: [
        { op: "set_parameter", objectId: "proc_assembly", path: ["capacity"], value: 5 },
        { op: "remove_object", id: "does_not_exist" },
      ],
    });
    expect(e.code).toBe("invalid_input");
    expect(e.issues?.[0]?.path).toEqual(["ops", 1]);
    expect(docText(s)).toBe(before);
    expect(s.revision).toBe(rev);
  });

  it("rejects edits that would break the schema", async () => {
    const s = await sample();
    const e = await err(s, "model.apply", {
      expectedRevision: s.revision,
      ops: [{ op: "set_parameter", objectId: "proc_assembly", path: ["capacity"], value: -1 }],
    });
    expect(e.code).toBe("invalid_input");
  });

  it("accepts kind labels and aliases and reports a per-object diff", async () => {
    const s = await sample();
    const out = await ok<{ diff: SemanticDiff }>(s, "model.apply", {
      expectedRevision: s.revision,
      ops: [
        {
          op: "add_object",
          object: {
            id: "svc_pack",
            name: "Pack",
            kind: "Service",
            processTime: { kind: "constant", value: 1, unit: "min" },
          },
        },
      ],
    });
    expect(out.diff.entries).toEqual([
      expect.objectContaining({ collection: "objects", id: "svc_pack", change: "added" }),
    ]);
    const inspected = await ok<{ objects: { id: string; label: string }[] }>(s, "model.inspect", {
      kind: "service",
    });
    expect(inspected.objects.find((o) => o.id === "svc_pack")?.label).toBe("Service");
  });

  it("model.diff previews without changing anything", async () => {
    const s = await sample();
    const before = docText(s);
    const rev = s.revision;
    const out = await ok<{ diff: SemanticDiff }>(s, "model.diff", {
      ops: [{ op: "set_parameter", objectId: "proc_assembly", path: ["capacity"], value: 4 }],
    });
    expect(out.diff.entries[0]).toMatchObject({ id: "proc_assembly", change: "changed" });
    expect(docText(s)).toBe(before);
    expect(s.revision).toBe(rev);
  });

  it("scenario create/update/delete are undoable transactions", async () => {
    const s = await sample();
    const before = docText(s);
    await ok(s, "scenario.create", {
      expectedRevision: s.revision,
      scenario: {
        id: "cap3",
        name: "Three",
        patches: [{ objectId: "proc_assembly", path: ["capacity"], value: 3 }],
      },
    });
    await ok(s, "scenario.update", {
      expectedRevision: s.revision,
      id: "cap3",
      name: "Three slots",
    });
    await ok(s, "scenario.delete", { expectedRevision: s.revision, id: "cap3" });
    for (let i = 0; i < 3; i++) await ok(s, "history.undo", { expectedRevision: s.revision });
    expect(docText(s)).toBe(before);
  });

  it("describes every kind of added or removed item by what it holds, not just its name", () => {
    const sample = loadSample("production-line");
    const project = {
      ...sample.project,
      model: {
        ...sample.project.model,
        tables: [RATES],
        datasets: [Dataset.parse({ id: "queue", name: "Queue", expr: 'contents("q_raw")' })],
        statistics: [Statistic.parse({ kind: "level", id: "wip", name: "WIP", value: "wip()" })],
      },
      dashboards: [
        Dashboard.parse({
          id: "main",
          name: "Main",
          items: [{ id: "queue", chart: { kind: "timePlot", datasets: ["queue"] } }],
        }),
      ],
      viewerParameters: [
        ViewerParameter.parse({
          id: "operators",
          label: "Assembly operators",
          objectId: "pool_operators",
          path: ["capacity"],
          range: { kind: "number", min: 1, max: 6, integer: true },
        }),
      ],
    };
    // demand-line carries every dynamics part; warehouse has none.
    const full = { project, layout: sample.layout, dynamics: loadSample("demand-line").dynamics };
    const empty = {
      project: Project.parse({
        schemaVersion: 1,
        name: "Empty",
        model: {},
        runSettings: project.runSettings,
      }),
      layout: Layout.parse({ schemaVersion: 1, units: "m" }),
      dynamics: loadSample("warehouse").dynamics,
    };
    for (const diff of [diffProjects(empty, full), diffProjects(full, empty)]) {
      const lines = describeDiff(diff, project.model);
      // The sample must exercise every collection, or this guard would skip one silently.
      expect(new Set(diff.entries.map((e) => e.collection))).toEqual(new Set(DIFF_COLLECTIONS));
      diff.entries.forEach((e, i) => {
        if (e.change !== "changed") expect(lines[i], `${e.collection} ${e.id}`).toMatch(/: \S/);
      });
    }
    const scenario = diffProjects(empty, full).entries.find((e) => e.collection === "scenarios");
    const line = describeDiff({ entries: scenario ? [scenario] : [] }, project.model)[0];
    expect(line).toContain("Assembly · capacity 2 → 3");
  });

  it("audits who did what, with the diff", async () => {
    const s = await sample();
    s.agentPolicy = { granted: new Set(["read", "write"]), requireApproval: new Set() };
    await ok(
      s,
      "model.apply",
      {
        expectedRevision: s.revision,
        ops: [{ op: "set_parameter", objectId: "proc_assembly", path: ["capacity"], value: 5 }],
      },
      AGENT,
    );
    const { entries } = await ok<{
      entries: { actor: string; command: string; diff: SemanticDiff | null }[];
    }>(s, "audit.list");
    const last = entries[0];
    expect(last).toMatchObject({ actor: "mcp:test-agent", command: "model.apply" });
    expect(last?.diff?.entries[0]?.id).toBe("proc_assembly");
  });
});

describe("permissions", () => {
  it("agents are read-only by default", async () => {
    const s = await sample();
    await ok(s, "model.inspect", {}, AGENT);
    const e = await err(
      s,
      "model.apply",
      { expectedRevision: s.revision, ops: [{ op: "remove_object", id: "q_buffer" }] },
      AGENT,
    );
    expect(e.code).toBe("permission_denied");
    expect(e.message).toContain('"write" scope');
    expect((await err(s, "simulation.start", {}, AGENT)).code).toBe("permission_denied");
  });

  it("approval-gated writes wait for the GUI and run on accept", async () => {
    const s = await sample();
    s.agentPolicy = { granted: new Set(["read", "write"]), requireApproval: new Set(["write"]) };
    const pending = nextEvent(s, "approval.pending");
    const call = s.dispatch(
      "model.apply",
      {
        expectedRevision: s.revision,
        ops: [{ op: "set_parameter", objectId: "proc_assembly", path: ["capacity"], value: 5 }],
      },
      AGENT,
    );
    const { approval } = await pending;
    const { approvals } = await ok<{ approvals: { id: string; diff: SemanticDiff | null }[] }>(
      s,
      "approval.list",
    );
    expect(approvals[0]?.diff?.entries[0]?.id).toBe("proc_assembly");
    expect((await err(s, "approval.accept", { id: approval.id }, AGENT)).code).toBe(
      "permission_denied",
    );
    await ok(s, "approval.accept", { id: approval.id }, GUI);
    expect((await call).ok).toBe(true);
  });

  it("the log entry of a command that waited for approval names the approval; others name none", async () => {
    const s = await sample();
    s.agentPolicy = { granted: new Set(["read", "write"]), requireApproval: new Set(["write"]) };
    const decided: string[] = [];
    let reject = false;
    s.events.on((e) => {
      if (e.type !== "approval.pending") return;
      decided.push(e.approval.id);
      const verb = reject ? "approval.reject" : "approval.accept";
      void s.dispatch(verb, { id: e.approval.id }, GUI);
    });
    const apply = (value: number) =>
      s.dispatch(
        "model.apply",
        {
          expectedRevision: s.revision,
          ops: [{ op: "set_parameter", objectId: "proc_assembly", path: ["capacity"], value }],
        },
        AGENT,
      );
    expect((await apply(5)).ok).toBe(true);
    reject = true;
    expect((await apply(6)).ok).toBe(false);
    await ok(s, "model.inspect", {}, AGENT);
    const { entries } = await ok<{
      entries: { command: string; ok: boolean; approvalId?: string }[];
    }>(s, "audit.list");
    const agentEntries = entries.filter(
      (e) => e.command === "model.apply" || e.command === "model.inspect",
    );
    expect(agentEntries.map((e) => [e.command, e.ok, e.approvalId])).toEqual([
      ["model.inspect", true, undefined],
      ["model.apply", false, decided[1]],
      ["model.apply", true, decided[0]],
    ]);
  });

  it("rejected approvals fail with approval_rejected and change nothing", async () => {
    const s = await sample();
    s.agentPolicy = { granted: new Set(["read", "write"]), requireApproval: new Set(["write"]) };
    const before = docText(s);
    s.events.on((e) => {
      if (e.type === "approval.pending")
        void s.dispatch("approval.reject", { id: e.approval.id, reason: "no" }, GUI);
    });
    const r = await s.dispatch(
      "model.apply",
      { expectedRevision: s.revision, ops: [{ op: "remove_object", id: "q_buffer" }] },
      AGENT,
    );
    expect(r.ok ? null : r.error.code).toBe("approval_rejected");
    expect(docText(s)).toBe(before);
  });

  it("agents cannot touch files outside approved roots", async () => {
    const s = session({
      fileRoots: ["/nonexistent-root-for-test"],
      agentPolicy: { granted: new Set(["read", "write"]), requireApproval: new Set() },
    });
    const e = await err(s, "project.open", { path: "/etc" }, AGENT);
    expect(e.code).toBe("unsafe_path");
  });
});

describe("editor-facing ops", () => {
  it("update_object with null removes an optional field, and undo restores it", async () => {
    const s = await sample();
    const before = docText(s);
    await ok(s, "model.apply", {
      expectedRevision: s.revision,
      ops: [{ op: "update_object", id: "proc_cutting", changes: { downtime: null } }],
    });
    const cutting = s.requireDoc().files.project.model.objects.find((o) => o.id === "proc_cutting");
    expect(cutting && "downtime" in cutting).toBe(false);
    await ok(s, "history.undo", { expectedRevision: s.revision });
    expect(docText(s)).toBe(before);
  });

  it("set_assumptions replaces only the named object's assumptions", async () => {
    const s = await sample();
    await ok(s, "model.apply", {
      expectedRevision: s.revision,
      ops: [
        {
          op: "set_assumptions",
          objectId: "proc_cutting",
          assumptions: [
            {
              id: "a_cut",
              statement: "Cutting time is measured.",
              status: "measured",
              subject: { objectId: "proc_cutting", field: "processTime" },
            },
          ],
        },
      ],
    });
    const ids = s.requireDoc().files.project.model.assumptions.map((a) => a.id);
    expect(ids).toEqual(["a_arrivals", "a_rework_rate", "a_transport", "a_cut"]);
    const e = await err(s, "model.apply", {
      expectedRevision: s.revision,
      ops: [
        {
          op: "set_assumptions",
          objectId: "proc_cutting",
          assumptions: [{ id: "a_x", statement: "x", status: "unknown" }],
        },
      ],
    });
    expect(e.code).toBe("invalid_input");
  });

  it("set_editor_layout stores presentation in layout.json and shows in the diff", async () => {
    const s = await sample();
    const editor = {
      floor: { width: 50, depth: 20 },
      diagram: { src_raw: { x: 0, y: 0 } },
      areas: [],
      routes: [],
      connections: {},
      embeddedQueues: {},
      rateArrivals: [],
    };
    const out = await ok<{ diff: SemanticDiff }>(s, "model.apply", {
      expectedRevision: s.revision,
      ops: [{ op: "set_editor_layout", editor }],
    });
    expect(s.requireDoc().files.layout.editor).toEqual(editor);
    expect(out.diff.entries).toEqual([
      expect.objectContaining({ collection: "layout", id: "editor", change: "added" }),
    ]);
  });
});

describe("reverting one transaction", () => {
  const capacity = (s: ReturnType<typeof session>, id: string) =>
    (s.requireDoc().files.project.model.objects.find((o) => o.id === id) as { capacity?: unknown })
      ?.capacity;

  it("undoes an earlier agent transaction while keeping later, unrelated edits", async () => {
    const s = session({
      agentPolicy: { granted: new Set(["read", "write"]), requireApproval: new Set() },
    });
    await ok(s, "sample.open", { name: "production-line" });
    const agent = await ok<{ revision: number }>(
      s,
      "model.apply",
      {
        expectedRevision: s.revision,
        ops: [{ op: "set_parameter", objectId: "proc_assembly", path: ["capacity"], value: 3 }],
      },
      AGENT,
    );
    await ok(s, "model.apply", {
      expectedRevision: s.revision,
      ops: [{ op: "set_parameter", objectId: "pool_operators", path: ["capacity"], value: 5 }],
    });
    const out = await ok<{ diff: SemanticDiff }>(s, "history.revert", {
      revision: agent.revision,
      expectedRevision: s.revision,
    });
    expect(out.diff.entries.map((e) => e.id)).toEqual(["proc_assembly"]);
    expect(capacity(s, "proc_assembly")).toBe(2);
    expect(capacity(s, "pool_operators")).toBe(5);
  });

  it("refuses when a later transaction changed the same object", async () => {
    const s = await sample();
    const first = await ok<{ revision: number }>(s, "model.apply", {
      expectedRevision: s.revision,
      ops: [{ op: "set_parameter", objectId: "proc_assembly", path: ["capacity"], value: 3 }],
    });
    await ok(s, "model.apply", {
      expectedRevision: s.revision,
      ops: [{ op: "set_parameter", objectId: "proc_assembly", path: ["capacity"], value: 4 }],
    });
    const e = await err(s, "history.revert", {
      revision: first.revision,
      expectedRevision: s.revision,
    });
    expect(e.code).toBe("conflict");
    expect(capacity(s, "proc_assembly")).toBe(4);
  });
});
