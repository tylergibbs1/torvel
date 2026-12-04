import { afterEach, describe, expect, it, vi } from "vitest";
import type { HistoryView } from "../src/data/history/history-feed.ts";
import { connectHistoryStream } from "../src/state/kpi-history.ts";
import { FIT } from "../src/workspace/timeline/time-window.ts";
import { timelineStore } from "../src/workspace/timeline/timeline-store.ts";
import { syntheticHistory } from "./timeline-fixtures.ts";

describe("timeline across runs", () => {
  afterEach(() => vi.useRealTimers());

  it("forgets the last run's zoom when a new run clears the history", () => {
    vi.useFakeTimers();
    let push: (view: HistoryView) => void = () => {};
    const off = connectHistoryStream({
      subscribeHistory: (listener) => {
        push = listener;
        return () => {};
      },
    });
    push({ history: syntheticHistory(2, 16, 3_600_000), version: 1 });
    vi.advanceTimersByTime(500);
    timelineStore.setState({
      view: { kind: "zoomed", window: { fromMs: 60_000, toMs: 120_000 }, follow: false },
    });
    push({ history: null, version: 2 });
    vi.advanceTimersByTime(500);
    expect(timelineStore.getState().view).toBe(FIT);
    off();
  });
});
