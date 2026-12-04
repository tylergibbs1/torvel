// @vitest-environment jsdom
import { checkTransitions } from "@torvel/fixtures";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { source } from "../src/data/source.ts";
import type { LogEntry, RunFrame, RunStatus } from "../src/data/types.ts";
import { connectRunStream } from "../src/state/run-store.ts";
import { timelineCommands } from "../src/workspace/timeline/commands.ts";
import {
  nextPlayhead,
  type Playhead,
  type PlayheadEvent,
} from "../src/workspace/timeline/playhead-machine.ts";
import { FIT } from "../src/workspace/timeline/time-window.ts";
import {
  pause,
  playForward,
  playPause,
  playReverse,
  timelineStore,
} from "../src/workspace/timeline/timeline-store.ts";

const frame = (status: Exclude<RunStatus, "failed">, time = 3600): RunFrame => ({
  status,
  time,
  horizon: 28_800,
  warmup: 0,
  speed: 100,
  events: 0,
  blocks: {},
  entities: [],
  kpis: {
    throughputPerHour: 0,
    wip: 0,
    meanCycleTimeMin: null,
    utilization: 0,
    completed: 0,
    arrived: 0,
  },
});

let push: (f: RunFrame | null) => void = () => {};
let off: () => void = () => {};
beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(source, "seekRun").mockImplementation(() => {});
  vi.spyOn(source, "pauseRun").mockImplementation(() => {});
  off = connectRunStream({
    subscribeRun: (l) => {
      push = l;
      return () => {};
    },
    subscribeLog: (_l: (entries: readonly LogEntry[]) => void) => () => {},
  });
  push(frame("paused"));
});
afterEach(() => {
  pause();
  push(null);
  off();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("reverse play", () => {
  it.each(["running", "cancelled", "ready"] as const)(
    "stops when the run turns %s under it, and seeks no more",
    (status) => {
      // Regression: Resume from the toolbar (or Stop, or a new run) left the reverse timer
      // seeking the run back, which forced it to paused again within 100 ms.
      playReverse();
      expect(timelineStore.getState().playhead.kind).toBe("reversing");
      push(frame(status));
      expect(timelineStore.getState().playhead.kind).toBe("still");
      vi.mocked(source.seekRun).mockClear();
      vi.advanceTimersByTime(1000);
      expect(source.seekRun).not.toHaveBeenCalled();
    },
  );

  it("walks the playhead back while the run stays paused", () => {
    playReverse();
    vi.advanceTimersByTime(250);
    expect(timelineStore.getState().playhead.kind).toBe("reversing");
    expect(source.seekRun).toHaveBeenCalled();
  });

  it("shows Pause on play/pause while reversing, since pressing it pauses", () => {
    const playPause = (playhead: Playhead) =>
      timelineCommands("paused", FIT, "connected", playhead).find(
        (c) => c.id === "timeline.playPause",
      );
    expect(playPause({ kind: "reversing" })).toMatchObject({ icon: "pause" });
    expect(playPause({ kind: "still" })).toMatchObject({ icon: "play" });
  });

  it.each([null, "ready", "starting", "running", "paused", "completed", "cancelled"] as const)(
    "answers every playhead state × event when the run turns %s",
    (status) => {
      expect(
        checkTransitions<Playhead, PlayheadEvent>({
          transition: nextPlayhead,
          states: { still: { kind: "still" }, reversing: { kind: "reversing" } },
          events: {
            reverse: { type: "reverse" },
            stop: { type: "stop" },
            run: { type: "run", status },
          },
          expected: {
            still: { reverse: "reversing", stop: "same", run: "same" },
            reversing: {
              reverse: "same",
              stop: "still",
              run: status === "paused" ? "same" : "still",
            },
          },
        }),
      ).toEqual([]);
    },
  );
});

describe("play on an ended run", () => {
  it.each([
    ["play/pause", playPause],
    ["play forward", playForward],
  ] as const)("%s plays it again from the start, as Run does", (_name, play) => {
    // Regression: Play stayed enabled on a run at its horizon but did nothing.
    const resume = vi.spyOn(source, "resumeRun").mockImplementation(() => {});
    push(frame("completed", 28_800));
    vi.advanceTimersByTime(200);
    play();
    expect(vi.mocked(source.seekRun)).toHaveBeenLastCalledWith(0);
    expect(resume).toHaveBeenCalledTimes(1);
  });
});
