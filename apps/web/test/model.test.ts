import { describe, expect, it } from "vitest";
import {
  convertDistribution,
  formatDistribution,
  meanSeconds,
  readDistribution,
} from "../src/data/distribution.ts";
import { sampleDocument } from "../src/data/mock/sample-line.ts";
import { estimate } from "../src/lib/stats.ts";
import { addBlock, connect, deleteObjects, duplicateObjects } from "../src/state/document-ops.ts";
import {
  beginGesture,
  cancelGesture,
  canRedo,
  canUndo,
  commit,
  createHistory,
  endGesture,
  redo,
  transient,
  undo,
} from "../src/state/history.ts";

describe("readDistribution", () => {
  it("parses each distribution and round-trips through formatDistribution", () => {
    for (const text of [
      "constant(5)",
      "uniform(2, 4)",
      "triangular(1, 2, 6)",
      "exponential(3)",
      "lognormal(10, 4)",
      "erlang(3, 12)",
      "empirical(1, 2, 3)",
    ]) {
      const r = readDistribution(text, "min");
      expect(r.ok, text).toBe(true);
      if (r.ok) expect(readDistribution(formatDistribution(r.value), "min")).toEqual(r);
    }
  });

  it("treats a bare number as a constant in the field's unit", () => {
    expect(readDistribution("12", "s")).toEqual({
      ok: true,
      value: { kind: "constant", value: 12, unit: "s" },
    });
  });

  it("rejects empty, negative, unknown and wrong-arity input with a position", () => {
    for (const text of [
      "",
      "-1",
      "gamma(1, 2)",
      "uniform(1)",
      "triangular(5, 2, 1)",
      "lognormal(10, 0)",
      "lognormal(-1, 2)",
      "lognormal_log(0, 0)",
      "erlang(2.5, 10)",
      "erlang(0, 10)",
      "erlang(1001, 10)",
      "erlang(2, 0)",
    ]) {
      const r = readDistribution(text, "s");
      expect(r.ok, text).toBe(false);
      if (!r.ok) expect(r.error.at).toBeGreaterThanOrEqual(0);
    }
  });

  it.each([
    ["triangular(4, 5, 7)triangle(1, 2, 3)", "Unexpected text after triangular(4, 5, 7)"],
    ["triangle(1, 2, 3)", 'Unknown distribution "triangle": did you mean triangular?'],
    ["expo(5)", 'Unknown distribution "expo": did you mean exponential?'],
  ])("says what is wrong with %j in the modeller's terms", (text, message) => {
    const r = readDistribution(text, "min");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.message).toBe(message);
  });

  it("reads lognormal_log(mu, sigma) in log space and keeps it as mean and sd", () => {
    const r = readDistribution("lognormal_log(-1, 0.5)", "h");
    if (!r.ok || r.value.kind !== "lognormal") throw new Error("parse failed");
    expect(r.value.mean).toBeCloseTo(Math.exp(-0.875), 9);
    expect(r.value.sd).toBeCloseTo(Math.exp(-0.875) * Math.sqrt(Math.exp(0.25) - 1), 9);
  });

  it.each(["lognormal(10, 4)", "erlang(3, 12)"])("keeps the mean of %s across units", (text) => {
    const r = readDistribution(text, "min");
    if (!r.ok) throw new Error("parse failed");
    expect(meanSeconds(r.value)).toBeCloseTo(text.startsWith("erlang") ? 720 : 600, 9);
    expect(meanSeconds(convertDistribution(r.value, "h"))).toBeCloseTo(meanSeconds(r.value), 6);
  });

  it("keeps the mean when converting units", () => {
    const r = readDistribution("triangular(70, 95, 130)", "s");
    if (!r.ok) throw new Error("parse failed");
    expect(meanSeconds(convertDistribution(r.value, "min"))).toBeCloseTo(meanSeconds(r.value), 6);
  });
});

describe("history", () => {
  it("undoes and redoes commits in order", () => {
    let h = commit(commit(createHistory(0), 1, "one"), 2, "two");
    h = undo(h);
    expect(h.present).toBe(1);
    expect(canRedo(h)).toBe(true);
    h = redo(h);
    expect(h.present).toBe(2);
    h = commit(undo(h), 3, "three");
    expect(canRedo(h)).toBe(false);
  });

  it("collapses a gesture's transient updates into one undo step", () => {
    let h = beginGesture(createHistory(0));
    for (const v of [1, 2, 3]) h = transient(h, v);
    h = endGesture(h, "drag");
    expect(h.present).toBe(3);
    h = undo(h);
    expect(h.present).toBe(0);
    expect(canUndo(h)).toBe(false);
  });

  it("keeps the gesture's start undoable when an edit lands mid-gesture", () => {
    // Regression: a commit during a drag recorded the mid-drag state and dropped the start, so
    // undo could never return to where the drag began.
    let h = transient(beginGesture(createHistory(0)), 5);
    h = commit(h, 7, "edit");
    h = undo(undo(h));
    expect(h.present).toBe(0);
    expect(canUndo(h)).toBe(false);
  });

  it("cancels a gesture back to where it began, with nothing to undo", () => {
    let h = beginGesture(commit(createHistory(0), 1, "one"));
    for (const v of [2, 3]) h = transient(h, v);
    h = cancelGesture(h);
    expect(h.present).toBe(1);
    expect(h.gestureBase).toBeNull();
    expect(h.past).toHaveLength(1);
    expect(h.presentLabel).toBe("one");
  });
});

describe("document ops", () => {
  it("adds, duplicates and deletes blocks with their connections", () => {
    const doc = sampleDocument();
    const added = addBlock(doc, "queue", { x: 0, y: 0 });
    expect(added.doc.blocks[added.id]?.kind).toBe("queue");
    const first = doc.order[0];
    if (!first) throw new Error("empty sample");
    const dup = duplicateObjects(doc, [first]);
    expect(dup.doc.order.length).toBe(doc.order.length + 1);
    const del = deleteObjects(doc, [first]);
    expect(del.blocks[first]).toBeUndefined();
    expect(del.connections.some((c) => c.from === first || c.to === first)).toBe(false);
  });

  it("rejects connections the flowchart cannot carry", () => {
    const doc = sampleDocument();
    const kinds = (k: string) => doc.order.find((id) => doc.blocks[id]?.kind === k) ?? "";
    expect(connect(doc, kinds("sink"), "out", kinds("queue"))).toMatchObject({
      ok: false,
      reason: "noOutput",
    });
    expect(connect(doc, kinds("queue"), "out", kinds("source"))).toMatchObject({
      ok: false,
      reason: "noInput",
    });
    expect(connect(doc, kinds("queue"), "out", kinds("queue"))).toMatchObject({
      ok: false,
      reason: "self",
    });
    expect(connect(doc, "nope", "out", kinds("queue"))).toMatchObject({
      ok: false,
      reason: "notBlocks",
    });
  });
});

describe("stats", () => {
  it("computes a t-based 95% interval and needs two values for one", () => {
    expect(estimate([5]).half).toBeNull();
    const e = estimate([1, 2, 3, 4, 5]);
    expect(e.mean).toBe(3);
    expect(e.half).toBeCloseTo((2.7764451051977987 * Math.sqrt(2.5)) / Math.sqrt(5), 6);
  });
});
