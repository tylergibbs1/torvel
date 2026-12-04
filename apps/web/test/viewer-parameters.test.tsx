// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ViewerParameterId, type ViewerState } from "@torvel/contracts";
import { FieldMessagesProvider, ToastProvider, TooltipProvider } from "@torvel/ui";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { sampleDocument, sampleProject } from "../src/data/mock/sample-line.ts";
import { type ProjectAccess, source } from "../src/data/source.ts";
import type { RunFrame } from "../src/data/types.ts";
import type { ViewerAccess } from "../src/data/viewer.ts";
import en from "../src/locales/en.json";
import { FIELD_MESSAGES } from "../src/locales/field-messages.ts";
import { t } from "../src/locales/t.ts";
import { createModelStore, ModelStoreProvider } from "../src/state/model-store.ts";
import { connectRunStream } from "../src/state/run-store.ts";
import { useUi } from "../src/state/ui-store.ts";
import { PropertiesPanel } from "../src/workspace/properties/PropertiesPanel.tsx";
import { scenarioIdOf } from "../src/workspace/viewer/ExportScenarioDialog.tsx";

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  // jsdom has no Web Animations; the toast's exit asks for them.
  Element.prototype.getAnimations ??= () => [];
});

const writable = source as { viewer: ViewerAccess | null };
const offline = source.viewer;
afterEach(() => {
  cleanup();
  writable.viewer = offline;
  useUi.getState().select([]);
});

const runListeners = new Set<(f: RunFrame | null) => void>();
const stopRuns = connectRunStream({
  subscribeRun: (l) => {
    runListeners.add(l);
    return () => runListeners.delete(l);
  },
  subscribeLog: () => () => {},
});
afterAll(stopRuns);

function emitRun(status: RunFrame["status"] | null) {
  const frame =
    status === null
      ? null
      : ({
          status,
          time: 60,
          speed: 100,
          events: 4,
          blocks: {},
          entities: [],
        } as unknown as RunFrame);
  act(() => {
    for (const l of runListeners) l(frame);
  });
}

const state = (value: number, lastRun: number | null = null): ViewerState => ({
  access: "view",
  scenario: "baseline",
  parameters: [
    {
      id: ViewerParameterId.parse("operators"),
      label: "Assembly operators",
      objectId: "pool_operators",
      path: ["capacity"],
      range: { kind: "number", min: 1, max: 6, integer: true },
      saved: 2,
      value,
      changed: value !== 2,
      lastRun,
    },
  ],
});

function fakeViewer(refuse: string | null = null, lastRun: number | null = null) {
  const set = vi.fn(async (_s: string, values: Readonly<Record<string, number | null>>) => {
    if (refuse !== null) throw new Error(refuse);
    return state(values.operators ?? 2, lastRun);
  });
  writable.viewer = {
    parameters: async () => state(2, lastRun),
    set,
    reset: async () => {},
    exportScenario: async () => "/tmp/x.json",
  };
  return set;
}

function renderPanel(access: ProjectAccess, selection: readonly string[] = []) {
  act(() => useUi.getState().select(selection));
  const store = createModelStore({ project: sampleProject, document: sampleDocument(), access });
  render(
    <ModelStoreProvider store={store}>
      <TooltipProvider>
        <FieldMessagesProvider messages={FIELD_MESSAGES}>
          <ToastProvider>
            <PropertiesPanel />
          </ToastProvider>
        </FieldMessagesProvider>
      </TooltipProvider>
    </ModelStoreProvider>,
  );
}

const VIEW: ProjectAccess = { kind: "view", dir: "/projects/line" };

describe("viewer parameters in Properties", () => {
  it("keeps the allowed parameters live among the disabled rest, and applies a change", async () => {
    const set = fakeViewer();
    // The pool itself: its own form is disabled, its viewer parameter is not.
    renderPanel(VIEW, ["pool_operators"]);
    const input = await screen.findByRole("spinbutton", { name: "Assembly operators" });
    expect((input as HTMLInputElement).disabled).toBe(false);
    // Everything else in the panel stays disabled, with the reason shown once above it.
    expect(screen.getByText(t("viewer.editReason"))).toBeTruthy();
    const others = screen
      .getAllByRole("spinbutton")
      .filter((e) => e !== input) as HTMLInputElement[];
    expect(others.length).toBeGreaterThan(0);
    for (const e of others) expect(e.disabled).toBe(true);

    fireEvent.change(input, { target: { value: "3" } });
    await act(async () => {
      fireEvent.keyDown(input, { key: "Enter" });
    });
    expect(set).toHaveBeenCalledWith("baseline", { operators: 3 });
    await screen.findByText(t("viewer.params.saved", { value: 2 }));
  });

  it("says why a value was not applied", async () => {
    fakeViewer("Assembly operators must be from 1 to 6; got 3.");
    renderPanel(VIEW);
    const input = await screen.findByRole("spinbutton", { name: "Assembly operators" });
    fireEvent.change(input, { target: { value: "3" } });
    await act(async () => {
      fireEvent.keyDown(input, { key: "Enter" });
    });
    await waitFor(() => expect(screen.getByText(t("viewer.params.refused"))).toBeTruthy());
  });

  it("is not there while the project is open for editing", () => {
    fakeViewer();
    renderPanel({ kind: "edit" });
    expect(screen.queryByText(t("viewer.params.title"))).toBeNull();
  });

  it("keeps the what-if live during a run, says the run kept its value, and never claims other edits", async () => {
    const set = fakeViewer(null, 2);
    emitRun("running");
    try {
      renderPanel(VIEW);
      const input = await screen.findByRole("spinbutton", { name: "Assembly operators" });
      expect((input as HTMLInputElement).disabled).toBe(false);
      // Every other field is locked, so the run line must not promise that edits apply later.
      expect(screen.queryByText(en["props.live.nextRun"])).toBeNull();
      fireEvent.change(input, { target: { value: "4" } });
      await act(async () => {
        fireEvent.keyDown(input, { key: "Enter" });
      });
      expect(set).toHaveBeenCalledWith("baseline", { operators: 4 });
      await screen.findByText(t("viewer.params.thisRun", { ran: 2, next: 4 }));
    } finally {
      emitRun(null);
    }
  });

  it("after a run ends, says what it used next to the value the next run uses", async () => {
    fakeViewer(null, 2);
    emitRun("completed");
    try {
      renderPanel(VIEW);
      const input = await screen.findByRole("spinbutton", { name: "Assembly operators" });
      fireEvent.change(input, { target: { value: "5" } });
      await act(async () => {
        fireEvent.keyDown(input, { key: "Enter" });
      });
      await screen.findByText(t("viewer.params.lastRun", { ran: 2, next: 5 }));
    } finally {
      emitRun(null);
    }
  });

  it("names an exported scenario after its title", () => {
    expect(scenarioIdOf("Three operators")).toBe("three_operators");
    expect(scenarioIdOf("3 shifts!")).toBe("s_3_shifts");
    expect(scenarioIdOf("…")).toBe("s_viewer");
  });
});
