import { describe, expect, it } from "vitest";
import type { AgentActivity, DiffRow } from "../src/data/types.ts";
import {
  groupActivity,
  groupByObject,
  summaryText,
  touchedBlocks,
  unusualScope,
} from "../src/workspace/agent/activity-summary.ts";

const field = (objectId: string, f: string): DiffRow => ({
  objectId,
  object: objectId.toUpperCase(),
  subject: "block",
  change: "changed",
  field: f,
  before: "1",
  after: "2",
});

const act = (over: Partial<AgentActivity> & Pick<AgentActivity, "id">): AgentActivity => ({
  time: "10:00:00",
  at: 0,
  agent: "claude",
  command: "model.apply",
  scope: "write",
  summary: "",
  diff: [],
  status: "applied",
  revision: null,
  simTime: null,
  approvalId: null,
  ...over,
});

describe("agent activity summary", () => {
  it("counts changed objects, not fields, and names what ran", () => {
    const items = [
      act({ id: "2", command: "experiment.run", scope: "run" }),
      act({
        id: "1",
        diff: [field("a", "capacity"), field("a", "servers"), field("b", "x"), field("c", "y")],
      }),
    ];
    expect(summaryText(items, "done")).toBe("Changed 3 blocks · Ran 1 experiment");
  });

  it("asks in the present tense while waiting, and says what came and went", () => {
    const items = [
      act({
        id: "1",
        status: "proposed",
        diff: [
          { ...field("q", "x"), change: "added", field: null, contents: [] },
          {
            ...field("e", "x"),
            subject: "connection",
            change: "removed",
            field: null,
            contents: [],
          },
          {
            ...field("f", "x"),
            subject: "connection",
            change: "removed",
            field: null,
            contents: [],
          },
        ],
      }),
    ];
    expect(summaryText(items, "ask")).toBe("Add 1 block · Remove 2 connections");
  });

  it("folds reads and denials into short clauses, and falls back to the command", () => {
    const items = [
      act({ id: "3", command: "model.inspect", scope: "read" }),
      act({ id: "2", command: "model.inspect", scope: "read" }),
      act({ id: "1", command: "experiment.run", scope: "run", status: "denied" }),
    ];
    expect(summaryText(items, "done")).toBe(
      "Read the model 2 times · 1 request denied: missing scope",
    );
    expect(summaryText([act({ id: "x", command: "project.save" })], "done")).toBe("Ran 1 command");
  });

  it("gives each edit its own row and each approval its own row, approvals first", () => {
    const feed = [
      act({ id: "3" }),
      act({ id: "p", status: "proposed" }),
      act({ id: "2" }),
      act({ id: "1", agent: "codex" }),
    ];
    expect(groupActivity(feed).map((g) => [g.kind, g.id])).toEqual([
      ["pending", "p"],
      ["settled", "3"],
      ["settled", "2"],
      ["settled", "1"],
    ]);
  });

  it("shows a scope chip only when it is not the default", () => {
    expect(unusualScope([act({ id: "1" })])).toBeNull();
    expect(unusualScope([act({ id: "1", scope: "run" })])).toBe("run");
    expect(unusualScope([act({ id: "1", scope: "run" }), act({ id: "2" })])).toBeNull();
  });

  it("groups diff rows per object and lists the blocks to show on the canvas", () => {
    const rows = [field("a", "capacity"), field("b", "x"), field("a", "servers")];
    expect(groupByObject(rows).map((o) => [o.objectId, o.rows.length])).toEqual([
      ["a", 2],
      ["b", 1],
    ]);
    expect(
      touchedBlocks([
        act({ id: "1", diff: [...rows, { ...field("e", "x"), subject: "connection" }] }),
      ]),
    ).toEqual(["a", "b"]);
  });
});
