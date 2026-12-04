/**
 * The rules of `pnpm check:layout-shift` (apps/web/scripts/layout-shift/judge.ts): what counts
 * as a move the user did not make, how a skeleton is scored against its view, and the ratchet.
 */
import { describe, expect, it } from "vitest";
import {
  compareStructure,
  iou,
  judgeAction,
  LATE_MS,
  ratchet,
} from "../scripts/layout-shift/judge.ts";
import type { Move, Recording } from "../scripts/layout-shift/probe.ts";

const rec = (over: Partial<Recording>): Recording => ({
  shifts: [],
  moves: [],
  inputs: [],
  frames: [],
  now: 5000,
  ...over,
});
const move = (name: string, t: number): Move => ({
  t,
  name,
  from: [0, 0, 80, 28],
  to: [30, 0, 80, 28],
});

describe("judging an action", () => {
  it("passes a still page", () => {
    expect(judgeAction({ id: "a" }, rec({ inputs: [100] })).problems).toEqual([]);
  });

  it("flags chrome the action was not meant to move", () => {
    const v = judgeAction(
      { id: "a" },
      rec({ inputs: [100], moves: [move("toolbar:run.toggle", 120)] }),
    );
    expect(v.moved).toEqual(["toolbar:run.toggle"]);
  });

  it("allows the move the user asked for, right as they asked", () => {
    const v = judgeAction(
      { id: "a", moves: ["^panel:"] },
      rec({ inputs: [100], moves: [move("panel:center", 140)] }),
    );
    expect(v.problems).toEqual([]);
  });

  it("flags an expected move that lands late: something arrived and pushed it", () => {
    const t = 100 + LATE_MS + 1;
    const frames = Array.from({ length: 30 }, (_, i) => 100 + i * 16);
    const v = judgeAction(
      { id: "a", moves: ["^panel:"] },
      rec({ inputs: [100], frames, moves: [move("panel:center", t)] }),
    );
    expect(v.moved).toEqual(["panel:center"]);
  });

  it("allows a move that lands on the first frames after a slow render", () => {
    const t = 100 + LATE_MS + 300;
    const v = judgeAction(
      { id: "a", moves: ["^panel:"] },
      rec({ inputs: [100], frames: [t - 1], moves: [move("panel:center", t)] }),
    );
    expect(v.problems).toEqual([]);
  });

  it("counts layout shifts with no recent input, and ignores those after input", () => {
    const shift = (value: number, hadRecentInput: boolean) => ({
      t: 0,
      value,
      hadRecentInput,
      sources: [{ node: "div", from: [0, 0, 1, 1] as const, to: [0, 9, 1, 1] as const }],
    });
    const v = judgeAction({ id: "a" }, rec({ shifts: [shift(0.01, false), shift(0.5, true)] }));
    expect(v.cls).toBe(0.01);
    expect(v.problems).toHaveLength(1);
  });

  it("reports an action that could not run as an error, never as still", () => {
    expect(judgeAction({ id: "a" }, null, "not found").error).toBe("not found");
  });
});

describe("scoring a skeleton", () => {
  it("is 100% when every box lands where the view's does", () => {
    const boxes = { root: [0, 0, 100, 100] as const, "0": [0, 0, 100, 20] as const };
    expect(compareStructure("s", boxes, boxes, rec({})).match).toBe(100);
  });

  it("counts a box the view does not have as no overlap", () => {
    const v = compareStructure(
      "s",
      { root: [0, 0, 100, 100], "0": [0, 0, 100, 20] },
      { root: [0, 0, 100, 100] },
      rec({}),
    );
    expect(v.match).toBe(50);
    expect(v.mismatched).toEqual(["0: 0,0 100×20 vs missing"]);
  });

  it("measures overlap as intersection over union", () => {
    expect(iou([0, 0, 10, 10], [5, 0, 10, 10])).toBeCloseTo(50 / 150);
  });
});

describe("the ratchet", () => {
  const baseline = { actions: { a: 1 }, loading: { s: 90 } };
  const action = (problems: number) => ({
    id: "a",
    cls: 0,
    moved: [],
    problems: Array.from({ length: problems }, () => "moved"),
    error: null,
  });
  const loading = (match: number) => ({
    id: "s",
    match,
    mismatched: [],
    problems: [],
    error: null,
  });

  it("fails when an action gains a problem or a skeleton matches worse", () => {
    expect(ratchet([action(2)], [loading(90)], baseline).ok).toBe(false);
    expect(ratchet([action(1)], [loading(89)], baseline).ok).toBe(false);
  });

  it("passes and reports an improvement", () => {
    const r = ratchet([action(0)], [loading(95)], baseline);
    expect(r.ok).toBe(true);
    expect(r.better).toHaveLength(2);
  });

  it("holds a new action to zero problems", () => {
    expect(ratchet([{ ...action(1), id: "new" }], [], baseline).ok).toBe(false);
  });
});
