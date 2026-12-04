/**
 * User-facing timings (apps/web/src/lib/timings.ts) and the rules of `pnpm check:timings`
 * (apps/web/scripts/timings/judge.ts).
 */
import { describe, expect, it } from "vitest";
import { allowance, judge, median, ratchet } from "../scripts/timings/judge.ts";
import { TIMING_NAMES, TIMINGS, type TimingName } from "../src/lib/timing-budgets.ts";
import { type Clock, createTimings, timingTable } from "../src/lib/timings.ts";

function fakeClock() {
  let now = 0;
  const measures: { name: string; start: number; end: number }[] = [];
  const painted: (() => void)[] = [];
  const clock: Clock = {
    now: () => now,
    measure: (name, start, end) => {
      measures.push({ name, start, end });
    },
    afterPaint: (fn) => {
      painted.push(fn);
    },
  };
  return {
    clock,
    measures,
    advance: (ms: number) => {
      now += ms;
    },
    paint: () => {
      for (const fn of painted.splice(0)) fn();
    },
  };
}

describe("timings", () => {
  it("measures boot from the time origin", () => {
    const f = fakeClock();
    const timings = createTimings(f.clock);
    f.advance(420);
    timings.end("boot");
    expect(f.measures).toEqual([{ name: "torvel:boot", start: 0, end: 420 }]);
    expect(timings.recent()).toEqual([{ name: "boot", ms: 420, overBudget: false }]);
  });

  it("ignores an end with nothing started, so ends can sit on hot paths", () => {
    const f = fakeClock();
    const timings = createTimings(f.clock);
    timings.end("scrub");
    timings.endAfterPaint("view3d");
    f.paint();
    expect(f.measures).toEqual([]);
  });

  it("ends after paint, once, however often the view asks", () => {
    const f = fakeClock();
    const timings = createTimings(f.clock);
    f.advance(100);
    timings.start("view3d");
    f.advance(50);
    timings.endAfterPaint("view3d");
    timings.endAfterPaint("view3d");
    f.advance(16);
    f.paint();
    expect(f.measures).toEqual([{ name: "torvel:view3d", start: 100, end: 166 }]);
  });

  it("counts a burst from its first start, and a cancel drops it", () => {
    const f = fakeClock();
    const timings = createTimings(f.clock);
    timings.startOnce("scrub");
    f.advance(30);
    timings.startOnce("scrub");
    f.advance(30);
    timings.end("scrub");
    expect(timings.recent().at(-1)).toEqual({ name: "scrub", ms: 60, overBudget: false });
    timings.start("runResults");
    timings.cancel("runResults");
    timings.end("runResults");
    expect(f.measures.map((m) => m.name)).toEqual(["torvel:scrub"]);
  });

  it("marks a timing over its budget and tables the latest of each", () => {
    const f = fakeClock();
    const timings = createTimings(f.clock);
    timings.start("runResults");
    f.advance(TIMINGS.runResults.budgetMs + 1);
    timings.end("runResults");
    timings.start("runResults");
    f.advance(10);
    timings.end("runResults");
    expect(timingTable(timings.recent())).toEqual([
      { name: "runResults", ms: 10, budgetMs: TIMINGS.runResults.budgetMs, over: false },
    ]);
    expect(timings.recent()[0]?.overBudget).toBe(true);
  });
});

const all = (ms: number) =>
  Object.fromEntries(TIMING_NAMES.map((n) => [n, ms])) as Record<TimingName, number>;

describe("check:timings judge", () => {
  it("passes within budget and baseline", () => {
    expect(judge(all(10), all(10))).toEqual([]);
  });

  it("fails a timing over its budget", () => {
    const over = { ...all(10), scrub: TIMINGS.scrub.budgetMs + 1 };
    expect(judge(over, {})).toEqual([
      `scrub: ${TIMINGS.scrub.budgetMs + 1} ms is over its ${TIMINGS.scrub.budgetMs} ms budget`,
    ]);
  });

  it("fails a slowdown past the noise allowance, not one inside it", () => {
    expect(judge({ ...all(10), boot: allowance(100) }, { boot: 100 })).toEqual([]);
    expect(judge({ ...all(10), boot: allowance(100) + 1 }, { boot: 100 })).toHaveLength(1);
  });

  it("fails a timing that was not measured and a baseline entry that names nothing", () => {
    const { boot: _, ...rest } = all(10);
    expect(judge(rest, { gone: 5 })).toEqual([
      "boot: not measured",
      "baseline names gone, which is not a timing: remove it",
    ]);
  });

  it("ratchets the baseline down only", () => {
    expect(ratchet({ ...all(50), boot: 200 }, { boot: 100, scrub: 80, gone: 1 })).toEqual({
      ...all(50),
      boot: 100,
    });
  });

  it("takes the median of repeated runs", () => {
    expect(median([30, 10, 20])).toBe(20);
    expect(median([10, 20])).toBe(15);
    expect(median([])).toBeNull();
  });
});
