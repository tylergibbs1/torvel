// @vitest-environment jsdom
import { cleanup, render, renderHook } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { sampleDocument, sampleProject } from "../src/data/mock/sample-line.ts";
import type { LogEntry, RunFrame, RunStatus } from "../src/data/types.ts";
import { t } from "../src/locales/t.ts";
import { createModelStore, ModelStoreProvider } from "../src/state/model-store.ts";
import { connectRunStream } from "../src/state/run-store.ts";
import { useCommands } from "../src/workspace/commands.tsx";
import { Toolbar } from "../src/workspace/Toolbar.tsx";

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

/** The toolbar's Run toggle while the run store shows a run in `status` (null: no run). */
function toggleWhile(status: Exclude<RunStatus, "failed"> | null): HTMLElement {
  let push: (f: RunFrame | null) => void = () => {};
  const off = connectRunStream({
    subscribeRun: (l) => {
      push = l;
      return () => {};
    },
    subscribeLog: (_l: (entries: readonly LogEntry[]) => void) => () => {},
  });
  push(status === null ? null : frame(status));
  const store = createModelStore({ project: sampleProject, document: sampleDocument() });
  const wrapper = ({ children }: { children: React.ReactNode }) =>
    createElement(ModelStoreProvider, { store, children });
  const { result } = renderHook(() => useCommands(), { wrapper });
  const { container } = render(createElement(Toolbar, { commands: result.current }), {
    wrapper,
  });
  off();
  const button = container.querySelector<HTMLElement>('[data-handle="toolbar:run.toggle"]');
  if (button === null) throw new Error("no run toggle");
  return button;
}

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

afterEach(cleanup);

// "Resume" was clipped: the toggle had a fixed width that fitted "Run" and "Pause" but not it.
// The toggle now reserves the widest of its labels, so it neither clips nor moves in any locale.
describe("run toggle label", () => {
  const labels = [t("run.run"), t("run.pause"), t("run.resume")];
  for (const [status, shown] of [
    [null, t("run.run")],
    ["running", t("run.pause")],
    ["paused", t("run.resume")],
  ] as const) {
    it(`reserves every label and shows "${shown}" (${status ?? "no run"})`, () => {
      const button = toggleWhile(status);
      expect(button.className).not.toMatch(/(?<![\w-])w-\d/);
      const spans = [...button.querySelectorAll<HTMLElement>("[data-swap-label]")];
      expect(spans.map((s) => s.textContent)).toEqual(labels);
      const visible = spans.filter((s) => s.getAttribute("aria-hidden") !== "true");
      expect(visible.map((s) => s.textContent)).toEqual([shown]);
    });
  }
});
