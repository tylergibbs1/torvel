import { describe, expect, it } from "vitest";
import { addedPending, judge, parseScenario, runScenario } from "../src/index.ts";

const opens = parseScenario(
  {
    name: "opens-sample",
    about: "Opening a sample gives an object the test can read.",
    sample: "production-line",
    steps: [
      {
        command: "model.get_object",
        input: { id: "proc_assembly" },
        expect: { output: { object: { capacity: 2 } } },
      },
    ],
  },
  "opens-sample.json",
);

describe("scenario runner", () => {
  it("passes a scenario whose steps all meet their expectations", async () => {
    expect(judge(await runScenario(opens), null)).toEqual({ kind: "pass" });
  });

  it("fails a scenario that is marked pending but passes, so the entry gets removed", async () => {
    const outcome = judge(await runScenario(opens), "waiting on a fix");
    expect(outcome.kind).toBe("unexpected-pass");
  });

  it("accepts a pending scenario that still fails, and fails the same scenario unmarked", async () => {
    const broken = {
      ...opens,
      steps: [{ ...opens.steps[0], expect: { output: { object: { capacity: 9 } } } }],
    };
    const run = await runScenario(parseScenario(broken, "opens-sample.json"));
    expect(judge(run, "waiting on a fix").kind).toBe("pending");
    expect(judge(run, null).kind).toBe("fail");
  });

  it("only lets the pending list shrink", () => {
    expect(addedPending({ a: "x", b: "y" }, { a: "x" })).toEqual([]);
    expect(addedPending({ a: "x" }, { a: "x", c: "new" })).toEqual(["c"]);
  });
});
