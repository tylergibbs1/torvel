import { type BlockState, StateLegend, Tab, TabPanel, Tabs, TabsList } from "@unbuilt/ui";
import { Box, ChartColumn, FlaskConical, Map as MapIcon, Workflow } from "lucide-react";
import { lazy, type ReactElement, Suspense } from "react";
import { t } from "../locales/t.ts";
import { useRun } from "../state/run-store.ts";
import { useUi, type WorkspaceTab } from "../state/ui-store.ts";
import { PanelBoundary } from "./PanelBoundary.tsx";
import { ProcessCanvas } from "./process/ProcessCanvas.tsx";
import {
  ExperimentsSkeleton,
  LayoutSkeleton,
  ResultsSkeleton,
  ThreeSkeleton,
} from "./skeletons.tsx";

const LayoutView = lazy(() =>
  import("./layout/LayoutView.tsx").then((m) => ({ default: m.LayoutView })),
);
const ThreeView = lazy(() =>
  import("./three/ThreeView.tsx").then((m) => ({ default: m.ThreeView })),
);
const ExperimentsView = lazy(() =>
  import("./experiments/ExperimentsView.tsx").then((m) => ({ default: m.ExperimentsView })),
);
const ResultsView = lazy(() =>
  import("./results/ResultsView.tsx").then((m) => ({ default: m.ResultsView })),
);

export const TABS: readonly {
  value: WorkspaceTab;
  label: () => string;
  icon: ReactElement;
  shortcut: string;
}[] = [
  { value: "process", label: () => t("view.process"), icon: <Workflow />, shortcut: "Mod+1" },
  { value: "layout", label: () => t("view.layout"), icon: <MapIcon />, shortcut: "Mod+2" },
  { value: "3d", label: () => t("view.3d"), icon: <Box />, shortcut: "Mod+3" },
  {
    value: "experiments",
    label: () => t("view.experiments"),
    icon: <FlaskConical />,
    shortcut: "Mod+4",
  },
  { value: "results", label: () => t("view.results"), icon: <ChartColumn />, shortcut: "Mod+5" },
];

export function Center() {
  const tab = useUi((s) => s.tab);
  const setTab = useUi((s) => s.setTab);
  return (
    <Tabs value={tab} onValueChange={setTab} className="h-full bg-bg">
      <div className="flex h-9 shrink-0 items-stretch bg-surface-1 px-2 hairline-b">
        <TabsList aria-label={t("view.tabsLabel")}>
          {TABS.map((tab) => (
            <Tab key={tab.value} value={tab.value}>
              {tab.icon}
              {tab.label()}
            </Tab>
          ))}
        </TabsList>
      </div>
      {/* One boundary per lazy view: Process never suspends, and each tab loads in its own shape. */}
      <TabPanel value="process" className="relative">
        <PanelBoundary name="process">
          <ProcessCanvas />
          <RunStateKey />
        </PanelBoundary>
      </TabPanel>
      <TabPanel value="layout" className="relative">
        <PanelBoundary name="layout">
          <Suspense fallback={<LayoutSkeleton />}>
            <LayoutView />
          </Suspense>
        </PanelBoundary>
      </TabPanel>
      <TabPanel value="3d" className="relative">
        <PanelBoundary name="3d">
          <Suspense fallback={<ThreeSkeleton />}>
            <ThreeView />
          </Suspense>
        </PanelBoundary>
      </TabPanel>
      <TabPanel value="experiments" className="overflow-y-auto">
        <PanelBoundary name="experiments">
          <Suspense fallback={<ExperimentsSkeleton />}>
            <ExperimentsView />
          </Suspense>
        </PanelBoundary>
      </TabPanel>
      <TabPanel value="results" className="overflow-y-auto">
        <PanelBoundary name="results">
          <Suspense fallback={<ResultsSkeleton />}>
            <ResultsView />
          </Suspense>
        </PanelBoundary>
      </TabPanel>
    </Tabs>
  );
}

const CANVAS_STATES = [
  "busy",
  "idle",
  "blocked",
  "starved",
  "down",
  "setup",
] as const satisfies BlockState[];

/** Key to the state shapes on the flowchart, shown while a run gives blocks a state. */
function RunStateKey() {
  const live = useRun((s) => s.slow !== null);
  if (!live) return null;
  return (
    <StateLegend
      states={CANVAS_STATES}
      label={(s) => t(`state.${s}`)}
      className="pointer-events-none absolute bottom-3 left-1/2 z-10 -translate-x-1/2 rounded-control bg-surface-2 px-2.5 py-1 edge-out"
    />
  );
}
