// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { sampleDocument, sampleProject } from "../src/data/mock/sample-line.ts";
import { source } from "../src/data/source.ts";
import type { LogEntry, RunFrame, RunStatus } from "../src/data/types.ts";
import { createModelStore, ModelStoreProvider } from "../src/state/model-store.ts";
import { connectRunStream } from "../src/state/run-store.ts";
import { useCommands } from "../src/workspace/commands.tsx";

const frame = (status: Exclude<RunStatus, "failed">): RunFrame => ({
  status,
  time: 0,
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

/** The workspace commands while the run store shows a run in `status`. */
function commandsWhile(status: Exclude<RunStatus, "failed">) {
  let push: (f: RunFrame | null) => void = () => {};
  const off = connectRunStream({
    subscribeRun: (l) => {
      push = l;
      return () => {};
    },
    subscribeLog: (_l: (entries: readonly LogEntry[]) => void) => () => {},
  });
  push(frame(status));
  const store = createModelStore({ project: sampleProject, document: sampleDocument() });
  const { result, unmount } = renderHook(() => useCommands(), {
    wrapper: ({ children }) => createElement(ModelStoreProvider, { store, children }),
  });
  unmount();
  const stop = () => {
    push(null);
    off();
  };
  return { commands: result.current, off: stop };
}

afterEach(() => vi.restoreAllMocks());

describe("run commands", () => {
  it("steps a run that is still starting instead of starting another", () => {
    // Regression: Step's own idea of "live" left out "starting", so it restarted the run.
    const start = vi.spyOn(source, "startRun").mockImplementation(() => {});
    const step = vi.spyOn(source, "stepRun").mockImplementation(() => {});
    vi.spyOn(source, "pauseRun").mockImplementation(() => {});
    const { commands, off } = commandsWhile("starting");
    try {
      commands.find((c) => c.id === "run.step")?.run();
      expect(start).not.toHaveBeenCalled();
      expect(step).toHaveBeenCalledOnce();
    } finally {
      off();
    }
  });
});
