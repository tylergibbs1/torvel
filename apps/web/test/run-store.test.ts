import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LogEntry, RunFrame, RunStatus } from "../src/data/types.ts";
import { appendLog, connectRunStream, LOG_CAP, useRun } from "../src/state/run-store.ts";

function frame(time: number, status: Exclude<RunStatus, "failed"> = "running"): RunFrame {
  return {
    status,
    time,
    horizon: 28_800,
    warmup: 0,
    speed: 100,
    events: time,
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
  };
}

/** A run stream the test pushes into, like a source would. */
function fakeStream() {
  let run: (f: RunFrame | null) => void = () => {};
  let log: (l: readonly LogEntry[]) => void = () => {};
  return {
    stream: {
      subscribeRun(l: (f: RunFrame | null) => void) {
        run = l;
        return () => {};
      },
      subscribeLog(l: (entries: readonly LogEntry[]) => void) {
        log = l;
        return () => {};
      },
    },
    push: (f: RunFrame | null) => run(f),
    pushLog: (l: readonly LogEntry[]) => log(l),
  };
}

const readout = () => useRun.getState().slow;

let off: () => void = () => {};
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
});
afterEach(() => {
  off();
  vi.useRealTimers();
});

describe("run readouts", () => {
  it("publish the last frame of a burst once the stream goes quiet", () => {
    const s = fakeStream();
    off = connectRunStream(s.stream);
    s.push(frame(1));
    vi.advanceTimersByTime(50);
    s.push(frame(2));
    expect(readout()?.time).toBe(1);
    vi.advanceTimersByTime(200);
    expect(readout()?.time).toBe(2);
  });

  it("publish a pause at once", () => {
    const s = fakeStream();
    off = connectRunStream(s.stream);
    s.push(frame(1));
    vi.advanceTimersByTime(10);
    s.push(frame(1.5, "paused"));
    expect(readout()?.status).toBe("paused");
  });
});

const entry = (seq: number): LogEntry => ({
  seq,
  time: seq,
  level: "info",
  object: null,
  message: `e${seq}`,
});

describe("run log", () => {
  it("appends only new entries, caps the length and resets on an empty list", () => {
    const a = appendLog([], [entry(0), entry(1)]);
    expect(appendLog(a, [entry(0), entry(1)])).toBe(a);
    expect(appendLog(a, [entry(1), entry(2)]).map((e) => e.seq)).toEqual([0, 1, 2]);
    const many = Array.from({ length: LOG_CAP + 10 }, (_, i) => entry(i));
    const capped = appendLog([], many);
    expect(capped).toHaveLength(LOG_CAP);
    expect(capped[0]?.seq).toBe(10);
    expect(appendLog(a, [])).toEqual([]);
  });

  it("reaches the store at most once per readout window", () => {
    const s = fakeStream();
    off = connectRunStream(s.stream);
    s.pushLog([]);
    let updates = 0;
    const stop = useRun.subscribe(() => updates++);
    for (let i = 0; i < 5; i++) {
      s.pushLog(Array.from({ length: i + 1 }, (_, j) => entry(j)));
      vi.advanceTimersByTime(20);
    }
    vi.advanceTimersByTime(200);
    stop();
    expect(updates).toBe(1);
    expect(useRun.getState().log.map((e) => e.seq)).toEqual([0, 1, 2, 3, 4]);
  });
});
