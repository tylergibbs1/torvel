// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  Dashboard,
  type DashboardInput,
  DatasetId,
  type DatasetInput,
  Model,
} from "@torvel/contracts";
import { FieldMessagesProvider, ToastProvider, TooltipProvider } from "@torvel/ui";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { AnalysisAccess, RunAnalysis, RunEntry } from "../src/data/analysis.ts";
import { sampleDocument, sampleProject } from "../src/data/mock/sample-line.ts";
import { source } from "../src/data/source.ts";
import { FIELD_MESSAGES } from "../src/locales/field-messages.ts";
import { t } from "../src/locales/t.ts";
import { createModelStore, ModelStoreProvider } from "../src/state/model-store.ts";
import { ChartDialog } from "../src/workspace/results/dashboards/ChartDialog.tsx";
import { DashboardsSection } from "../src/workspace/results/dashboards/DashboardsSection.tsx";
import {
  moved,
  withChart,
  withEdited,
  withWidth,
} from "../src/workspace/results/dashboards/edits.ts";
import { dashboardsStore } from "../src/workspace/results/dashboards/store.ts";
import { undoStep } from "../src/workspace/server-undo.ts";

// ECharts needs a canvas; tiles are tested for what they draw, by name.
vi.mock("../src/workspace/results/EChart.tsx", () => ({
  EChart: ({ label }: { label: string }) => <div role="img" aria-label={label} />,
}));

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  Element.prototype.getAnimations ??= () => [];
});

const model = Model.parse({
  datasets: [
    {
      id: "wip",
      name: "Work in process",
      expr: "wip()",
      sample: { kind: "interval", every: { value: 1, unit: "h" } },
    },
  ],
});

const series = (values: number[]) => ({
  sampling: "interval" as const,
  unit: "number" as const,
  timesSeconds: values.map((_, i) => i * 3600),
  values,
  stride: 1,
  samples: values.length,
  final: values.at(-1) ?? 0,
});

const RUN: RunAnalysis = {
  runId: "run_20260101000000000_aaaaaa",
  scenario: "baseline",
  replications: 2,
  metrics: {
    "system.throughputPerHour": {
      kind: "interval",
      n: 2,
      mean: 12.5,
      stdDev: 0.5,
      ci: { level: 0.95, lower: 8, upper: 17, halfWidth: 4.5 },
    },
  },
  datasets: { wip: [series([0, 2, 3]), series([0, 4, 5])] },
  statisticUnits: {},
};

/** A server with dashboards the fake commands edit, and `runs` stored runs. */
function fakeAnalysis(runs: readonly RunEntry[], initial: DashboardInput[] = []) {
  let dashboards = initial.map((d) => Dashboard.parse(d));
  let revision = 1;
  const history: (typeof dashboards)[] = [];
  const commit = (next: typeof dashboards) => {
    history[revision] = dashboards;
    dashboards = next;
    revision += 1;
    return revision;
  };
  const access: AnalysisAccess = {
    project: async () => ({ dashboards, model }),
    runs: async () => runs,
    run: vi.fn(async () => RUN),
    runBatch: vi.fn(async () => RUN.runId),
    setDashboard: vi.fn(async (input: DashboardInput) => {
      const d = Dashboard.parse(input);
      return commit([...dashboards.filter((x) => x.id !== d.id), d]);
    }),
    removeDashboard: vi.fn(async (id: string) => commit(dashboards.filter((d) => d.id !== id))),
    setDataset: vi.fn(async (_: DatasetInput) => revision),
    revert: vi.fn(async (r: number) => commit(history[r - 1] ?? dashboards)),
  };
  (source as { analysis: AnalysisAccess | null }).analysis = access;
  return access;
}

function renderSection() {
  const store = createModelStore({
    project: sampleProject,
    document: sampleDocument(),
    access: { kind: "edit" },
  });
  render(
    <ModelStoreProvider store={store}>
      <TooltipProvider>
        <FieldMessagesProvider messages={FIELD_MESSAGES}>
          <ToastProvider>
            <DashboardsSection />
          </ToastProvider>
        </FieldMessagesProvider>
      </TooltipProvider>
    </ModelStoreProvider>,
  );
  return store;
}

const ONE_RUN: RunEntry[] = [
  {
    runId: RUN.runId,
    scenario: "baseline",
    createdAt: "2026-01-01T00:00:00Z",
    status: "completed",
  },
];
const byHandle = (h: string) => document.querySelector<HTMLElement>(`[data-handle="${h}"]`);

describe("Results dashboards", () => {
  afterEach(() => {
    cleanup();
    (source as { analysis: AnalysisAccess | null }).analysis = null;
    dashboardsStore.setState({
      project: { kind: "loading" },
      runs: { kind: "loading" },
      runId: null,
      run: null,
      dashboardId: null,
      view: "auto",
      running: false,
      runFailed: null,
    });
  });

  it("says why there are none offline", () => {
    renderSection();
    expect(screen.getByText(t("dashboards.offline"))).toBeTruthy();
  });

  it("creates a dashboard as one undoable step", async () => {
    const access = fakeAnalysis([]);
    const store = renderSection();
    await screen.findByText(t("dashboards.emptyNoRuns"));
    await act(async () => {
      fireEvent.click(byHandle("dashboards:create") as HTMLElement);
    });
    expect(access.setDashboard).toHaveBeenCalledWith({
      id: "dashboard_1",
      name: "Dashboard 1",
      items: [],
    });
    await screen.findByText(t("dashboards.emptyItems"));
    await act(() => undoStep(store, () => () => {}));
    expect(access.revert).toHaveBeenCalledTimes(1);
    await screen.findByText(t("dashboards.emptyNoRuns"));
  });

  it("draws the newest run's datasets and figures", async () => {
    fakeAnalysis(ONE_RUN, [
      {
        id: "main",
        name: "Main",
        items: [
          {
            id: "flow",
            chart: { kind: "kpi", metric: { scope: "system", metric: "throughputPerHour" } },
          },
          { id: "wip", width: 3, chart: { kind: "timePlot", datasets: ["wip"] } },
        ],
      },
    ]);
    renderSection();
    expect(await screen.findByRole("img", { name: "Work in process" })).toBeTruthy();
    expect(screen.getByText("12.50")).toBeTruthy();
    expect(screen.getByText(t("dashboards.interval", { half: "4.50" }))).toBeTruthy();
  });

  it("says when the run did not record a dataset a chart draws", async () => {
    const access = fakeAnalysis(ONE_RUN, [
      {
        id: "main",
        name: "Main",
        items: [{ id: "h", chart: { kind: "histogram", dataset: "wip" } }],
      },
    ]);
    vi.mocked(access.run).mockResolvedValue({ ...RUN, datasets: {} });
    renderSection();
    await screen.findByText(t("dashboards.notRecorded", { name: "Work in process" }));
  });

  it("shows the server's reason when a read fails, and retries", async () => {
    const access = fakeAnalysis(ONE_RUN);
    const project = vi.spyOn(access, "project").mockRejectedValueOnce(new Error("server gone"));
    renderSection();
    await screen.findByText("server gone");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: t("dashboards.retry") }));
    });
    await waitFor(() => expect(project).toHaveBeenCalledTimes(2));
    await screen.findByText(t("dashboards.empty"));
  });
});

describe("dashboard edits", () => {
  const d = Dashboard.parse({
    id: "main",
    name: "Main",
    items: [
      { id: "chart_1", chart: { kind: "histogram", dataset: "wip" } },
      { id: "chart_2", chart: { kind: "timePlot", datasets: ["wip"] } },
    ],
  });

  it("adds a chart under a free id, wide when it plots over time", () => {
    const next = withChart(d, {
      chart: { kind: "timePlot", datasets: [DatasetId.parse("wip")] },
      title: " ",
      axes: undefined,
    });
    expect(next.items.at(-1)).toEqual({
      id: "chart_3",
      width: 3,
      chart: { kind: "timePlot", datasets: ["wip"] },
    });
  });

  it("edits a chart in place: its drawing, title and axes, keeping its width", () => {
    const wide = Dashboard.parse(withWidth(d, "chart_1", 2));
    const next = withEdited(wide, "chart_1", {
      chart: { kind: "histogram", dataset: DatasetId.parse("wip"), bins: 10 },
      title: "WIP spread",
      axes: { yMax: 50 },
    });
    expect(next.items.map((i) => i.id)).toEqual(["chart_1", "chart_2"]);
    expect(next.items[0]).toEqual({
      id: "chart_1",
      width: 2,
      title: "WIP spread",
      chart: { kind: "histogram", dataset: "wip", bins: 10 },
      axes: { yMax: 50 },
    });
  });

  it("moves within the ends and changes one width", () => {
    expect(moved(d, "chart_2", -1).items.map((i) => i.id)).toEqual(["chart_2", "chart_1"]);
    expect(moved(d, "chart_1", -1).items.map((i) => i.id)).toEqual(["chart_1", "chart_2"]);
    expect(withWidth(d, "chart_1", 2).items.map((i) => i.width)).toEqual([2, 1]);
  });
});

describe("the chart dialog editing a chart", () => {
  afterEach(cleanup);

  it("starts from the chart and saves its new title and axes with the same drawing", async () => {
    const onSave = vi.fn(async () => null);
    const store = createModelStore({
      project: sampleProject,
      document: sampleDocument(),
      access: { kind: "edit" },
    });
    render(
      <ModelStoreProvider store={store}>
        <TooltipProvider>
          <ChartDialog
            model={model}
            initial={{
              id: "wip",
              width: 3,
              title: "WIP",
              chart: { kind: "timePlot", datasets: [DatasetId.parse("wip")] },
              axes: { yMax: 10 },
            }}
            onSave={onSave}
            onClose={() => {}}
          />
        </TooltipProvider>
      </ModelStoreProvider>,
    );
    const title = byHandle("dashboards:add:title") as HTMLInputElement;
    expect(title.value).toBe("WIP");
    expect((byHandle("dashboards:axes:yMax") as HTMLInputElement).value).toBe("10");
    fireEvent.change(title, { target: { value: "Work in process" } });
    fireEvent.change(byHandle("dashboards:axes:yMin") as HTMLElement, { target: { value: "12" } });
    expect(await screen.findByText(t("dashboards.axes.order"))).toBeTruthy();
    expect((byHandle("dashboards:add:submit") as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(byHandle("dashboards:axes:yMin") as HTMLElement, { target: { value: "0" } });
    await act(async () => {
      fireEvent.click(byHandle("dashboards:add:submit") as HTMLElement);
    });
    expect(onSave).toHaveBeenCalledWith({
      chart: { kind: "timePlot", datasets: ["wip"] },
      title: "Work in process",
      axes: { yMin: 0, yMax: 10 },
    });
  });
});
