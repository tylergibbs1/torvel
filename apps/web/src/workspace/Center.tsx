import { Icon, Tab, TabPanel, Tabs, TabsList } from "@torvel/ui";
import { lazy, type ReactElement, Suspense } from "react";
import { t } from "../locales/t.ts";
import { useUi, type WorkspaceTab } from "../state/ui-store.ts";
import { SpatialStage } from "./canvas/SpatialStage.tsx";
import { PanelBoundary } from "./PanelBoundary.tsx";
import { ProcessCanvas } from "./process/ProcessCanvas.tsx";
import { DynamicsSkeleton, ExperimentsSkeleton, ResultsSkeleton } from "./skeletons.tsx";
import { CAPTURE_MARK } from "./view-capture/mark.ts";

const ExperimentsView = lazy(() =>
  import("./experiments/ExperimentsView.tsx").then((m) => ({ default: m.ExperimentsView })),
);
const DynamicsView = lazy(() =>
  import("./dynamics/DynamicsView.tsx").then((m) => ({ default: m.DynamicsView })),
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
  {
    value: "process",
    label: () => t("view.process"),
    icon: <Icon name="flowchart" />,
    shortcut: "Mod+1",
  },
  {
    value: "layout",
    label: () => t("view.layout"),
    icon: <Icon name="floor-plan" />,
    shortcut: "Mod+2",
  },
  { value: "3d", label: () => t("view.3d"), icon: <Icon name="cube" />, shortcut: "Mod+3" },
  {
    value: "dynamics",
    label: () => t("view.dynamics"),
    icon: <Icon name="flowchart" />,
    shortcut: "Mod+6",
  },
  {
    value: "experiments",
    label: () => t("view.experiments"),
    icon: <Icon name="experiment" />,
    shortcut: "Mod+4",
  },
  {
    value: "results",
    label: () => t("view.results"),
    icon: <Icon name="chart-bars" />,
    shortcut: "Mod+5",
  },
];

/** Where view.capture finds this tab's panel (workspace/view-capture). */
function CaptureMark({ view }: { view: WorkspaceTab }) {
  return <span hidden {...{ [CAPTURE_MARK]: view }} />;
}

export function Center() {
  const tab = useUi((s) => s.tab);
  const setTab = useUi((s) => s.setTab);
  return (
    <Tabs value={tab} onValueChange={setTab} className="h-full">
      <div className="flex h-10 shrink-0 items-center bg-surface-1 px-2 hairline-b">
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
        </PanelBoundary>
        <CaptureMark view="process" />
      </TabPanel>
      <TabPanel value="layout" className="relative">
        <PanelBoundary name="layout">
          <SpatialStage tab="layout" />
        </PanelBoundary>
        <CaptureMark view="layout" />
      </TabPanel>
      <TabPanel value="3d" className="relative">
        <PanelBoundary name="3d">
          <SpatialStage tab="3d" />
        </PanelBoundary>
        <CaptureMark view="3d" />
      </TabPanel>
      <TabPanel value="dynamics" className="relative">
        <PanelBoundary name="dynamics">
          <Suspense fallback={<DynamicsSkeleton />}>
            <DynamicsView />
          </Suspense>
        </PanelBoundary>
        <CaptureMark view="dynamics" />
      </TabPanel>
      <TabPanel value="experiments" className="overflow-y-auto">
        <PanelBoundary name="experiments">
          <Suspense fallback={<ExperimentsSkeleton />}>
            <ExperimentsView />
          </Suspense>
        </PanelBoundary>
        <CaptureMark view="experiments" />
      </TabPanel>
      <TabPanel value="results" className="overflow-y-auto">
        <PanelBoundary name="results">
          <Suspense fallback={<ResultsSkeleton />}>
            <ResultsView />
          </Suspense>
        </PanelBoundary>
        <CaptureMark view="results" />
      </TabPanel>
    </Tabs>
  );
}
