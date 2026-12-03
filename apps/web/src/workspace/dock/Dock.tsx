import { Badge, IconButton, Tab, TabPanel, Tabs, TabsList, Tooltip } from "@unbuilt/ui";
import { Bot, ChevronDown, ChevronUp, CircleAlert, Gauge, TerminalSquare } from "lucide-react";
import { Suspense } from "react";
import { t } from "../../locales/t.ts";
import { panelCollapsed } from "../../state/panels.ts";
import { useProblems } from "../../state/problems-store.ts";
import { type DockTab, useUi } from "../../state/ui-store.ts";
import { PanelBoundary } from "../PanelBoundary.tsx";
import { AgentFeedSkeleton } from "../skeletons.tsx";
import { AgentFeed } from "./AgentFeed.tsx";
import { ConsoleLog } from "./ConsoleLog.tsx";
import { ProblemsList } from "./ProblemsList.tsx";
import { RunCells } from "./RunCells.tsx";

export function Dock() {
  const tab = useUi((s) => s.dockTab);
  const setTab = useUi((s) => s.setDockTab);
  const collapsed = useUi((s) => panelCollapsed(s.panels, "dock"));
  const dispatch = useUi((s) => s.dispatchPanels);
  const toggle = () => dispatch({ type: "toggle", id: "dock" });
  const problems = useProblems((s) => s.problems);
  const errors = problems.filter((p) => p.severity === "error").length;
  const warnings = problems.length - errors;

  return (
    <Tabs<DockTab> value={tab} onValueChange={setTab} className="h-full bg-surface-1">
      <div className="flex h-9 shrink-0 items-stretch gap-2 pr-1.5 pl-2 hairline-b">
        <TabsList aria-label={t("dock.label")}>
          <Tab value="run">
            <Gauge />
            {t("dock.run")}
          </Tab>
          <Tab value="problems">
            <CircleAlert />
            {t("dock.problems")}
            {problems.length > 0 && (
              <Badge tone={errors ? "danger" : "warning"}>{errors ? errors : warnings}</Badge>
            )}
          </Tab>
          <Tab value="console">
            <TerminalSquare />
            {t("dock.console")}
          </Tab>
          <Tab value="agent">
            <Bot />
            {t("dock.agent")}
          </Tab>
        </TabsList>
        <div className="flex-1" />
        <div className="flex items-center">
          <Tooltip
            content={collapsed ? t("dock.expand") : t("dock.collapse")}
            shortcut="Mod+J"
            side="top"
          >
            <IconButton
              size="sm"
              label={collapsed ? t("dock.expand") : t("dock.collapse")}
              data-handle="dock:toggle"
              icon={collapsed ? <ChevronUp /> : <ChevronDown />}
              onClick={toggle}
            />
          </Tooltip>
        </div>
      </div>
      {!collapsed && (
        <>
          <TabPanel value="run" className="@container overflow-auto">
            <PanelBoundary name="run">
              <RunCells />
            </PanelBoundary>
          </TabPanel>
          <TabPanel value="problems" className="overflow-auto">
            <PanelBoundary name="problems">
              <ProblemsList />
            </PanelBoundary>
          </TabPanel>
          <TabPanel value="console" className="overflow-hidden">
            <PanelBoundary name="console">
              <ConsoleLog />
            </PanelBoundary>
          </TabPanel>
          <TabPanel value="agent" className="overflow-auto">
            <PanelBoundary name="agent">
              <Suspense fallback={<AgentFeedSkeleton />}>
                <AgentFeed />
              </Suspense>
            </PanelBoundary>
          </TabPanel>
        </>
      )}
    </Tabs>
  );
}
