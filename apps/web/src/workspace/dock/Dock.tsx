import {
  Badge,
  Button,
  IconButton,
  Sparkline,
  Tab,
  TabPanel,
  Tabs,
  TabsList,
  Tooltip,
} from "@torvel/ui";
import {
  Bot,
  ChartGantt,
  ChevronDown,
  ChevronUp,
  CircleAlert,
  CircleX,
  Gauge,
  TerminalSquare,
  TriangleAlert,
} from "lucide-react";
import { Suspense } from "react";
import { fmt } from "../../lib/format.ts";
import { t } from "../../locales/t.ts";
import { useServerConnection } from "../../state/connection-store.ts";
import { type TrendKpi, useKpiTrend, useRunHistory } from "../../state/kpi-history.ts";
import { panelCollapsed } from "../../state/panels.ts";
import { useProblems } from "../../state/problems-store.ts";
import { useRunPhase } from "../../state/run-phase.ts";
import { useKpi, useRun } from "../../state/run-store.ts";
import { type DockTab, useUi } from "../../state/ui-store.ts";
import { usePendingApprovals } from "../agent/pending.ts";
import { CommandIconButton } from "../CommandButton.tsx";
import { findCommand, useCommands } from "../commands.tsx";
import { keyScope } from "../key-scope.ts";
import { PanelBoundary } from "../PanelBoundary.tsx";
import { AgentFeedSkeleton } from "../skeletons.tsx";
import { seekEnabled } from "../timeline/commands.ts";
import { MiniRuler } from "../timeline/MiniRuler.tsx";
import { Timeline } from "../timeline/Timeline.tsx";
import { AgentFeed } from "./AgentFeed.tsx";
import { ConsoleLog } from "./ConsoleLog.tsx";
import { ProblemsList } from "./ProblemsList.tsx";
import { RunCells } from "./RunCells.tsx";
import {
  ConnectionIndicator,
  ExperimentChip,
  ModelClock,
  RunStatusIndicator,
  useRunFailureToast,
} from "./RunStatus.tsx";

/**
 * The Run dock. Collapsed (the default) it is one status strip: model time, run state, the
 * headline KPIs with trends while a run exists, a Problems chip and shortcuts into Console and
 * Agent activity. Expanded it shows the Run, Problems, Console and Agent activity tabs.
 */
export function Dock() {
  const collapsed = useUi((s) => panelCollapsed(s.panels, "dock"));
  useRunFailureToast();
  // Timeline keys (Space, J/K/L, arrows) work with focus anywhere in the dock (UI-ARCHITECTURE §9).
  return collapsed ? (
    <DockStrip />
  ) : (
    <div className="h-full" {...keyScope("timeline")}>
      <DockTabs />
    </div>
  );
}

function useProblemCounts() {
  const problems = useProblems((s) => s.problems);
  const errors = problems.filter((p) => p.severity === "error").length;
  return { errors, warnings: problems.length - errors };
}

function ToggleDock() {
  const collapsed = useUi((s) => panelCollapsed(s.panels, "dock"));
  const dispatch = useUi((s) => s.dispatchPanels);
  const label = collapsed ? t("dock.expand") : t("dock.collapse");
  return (
    <Tooltip content={label} shortcut="Mod+J" side="top">
      <IconButton
        size="sm"
        label={label}
        data-handle="dock:toggle"
        icon={collapsed ? <ChevronUp /> : <ChevronDown />}
        onClick={() => dispatch({ type: "toggle", id: "dock" })}
      />
    </Tooltip>
  );
}

/**
 * The mini ruler while a run has recorded anything, with the way into the Timeline tab; nothing
 * (a spacer) before the first run, so the idle strip shows only what is actionable.
 */
function StripTimeline() {
  const phase = useRunPhase();
  const status = useRun((s) => s.slow?.status ?? null);
  const connection = useServerConnection();
  const commands = useCommands();
  const recorded = useRunHistory().history !== null;
  if (phase.kind === "idle" || phase.kind === "starting" || !recorded)
    return <div className="flex-1" />;
  const seek = seekEnabled(status, connection);
  return (
    <div className="flex min-w-0 flex-1 items-center gap-1">
      <MiniRuler canSeek={seek.ok} reason={seek.ok ? null : seek.reason} />
      <CommandIconButton command={findCommand(commands, "view.timeline")} size="sm" />
    </div>
  );
}

function DockStrip() {
  const setTab = useUi((s) => s.setDockTab);
  const phase = useRunPhase();
  const kpis = phase.kind !== "idle" && phase.kind !== "starting" && phase.kind !== "failed";
  const { errors, warnings } = useProblemCounts();
  return (
    <section
      aria-label={t("dock.strip")}
      data-handle="dock:strip"
      {...keyScope("timeline")}
      className="@container flex h-full min-w-0 items-center gap-3 pr-1 pl-3"
    >
      <RunStatusIndicator phase={phase} />
      <ModelClock phase={phase} />
      {kpis && (
        <>
          <StripKpi kpi="throughputPerHour" label={t("kpi.throughput")} unit={t("kpi.perHour")} />
          <StripKpi kpi="wip" label={t("kpi.wipShort")} digits={0} />
        </>
      )}
      <StripTimeline />
      <ExperimentChip />
      {errors + warnings > 0 && (
        <Tooltip content={t("dock.problemsCount", { errors, warnings })} side="top">
          <Button
            size="sm"
            variant="ghost"
            data-handle="dock:strip:problems"
            aria-label={t("dock.problemsCount", { errors, warnings })}
            className={errors > 0 ? "text-danger" : "text-warning"}
            onClick={() => setTab("problems")}
          >
            {errors > 0 ? <CircleX /> : <TriangleAlert />}
            <span className="tnum">{errors > 0 ? errors : warnings}</span>
          </Button>
        </Tooltip>
      )}
      <Button
        size="sm"
        variant="ghost"
        data-handle="dock:strip:console"
        className="text-muted-foreground"
        onClick={() => setTab("console")}
      >
        <TerminalSquare />
        {t("dock.console")}
      </Button>
      <ConnectionIndicator />
      <AgentShortcut onOpen={() => setTab("agent")} />
      <ToggleDock />
    </section>
  );
}

/** Opens Agent activity; carries how many approvals wait on the user. */
function AgentShortcut({ onOpen }: { onOpen: () => void }) {
  const waiting = usePendingApprovals().count;
  if (waiting === 0)
    return (
      <Tooltip content={t("dock.openAgent")} side="top">
        <IconButton
          size="sm"
          label={t("dock.openAgent")}
          data-handle="dock:strip:agent"
          icon={<Bot />}
          onClick={onOpen}
        />
      </Tooltip>
    );
  const label = t("dock.agentWaiting", { count: waiting });
  return (
    <Tooltip content={label} side="top">
      <Button
        size="sm"
        variant="ghost"
        aria-label={label}
        data-handle="dock:strip:agent"
        data-waiting={waiting}
        // Pending is amber everywhere (DESIGN.md Don't): never the violet of focus and selection.
        className="text-warning"
        onClick={onOpen}
      >
        <Bot />
        <span className="font-mono tnum">{waiting}</span>
      </Button>
    </Tooltip>
  );
}

function StripKpi({
  kpi,
  label,
  unit,
  digits = 1,
}: {
  kpi: Extract<TrendKpi, "throughputPerHour" | "wip">;
  label: string;
  unit?: string;
  digits?: number;
}) {
  const value = useKpi(kpi);
  const trend = useKpiTrend(kpi);
  return (
    <span
      className="hidden shrink-0 items-center gap-1.5 text-12 @lg:flex"
      data-handle={`dock:kpi:${kpi}`}
    >
      <span className="text-muted-foreground">{label}</span>
      <span className="font-mono text-fg tnum">
        {value === undefined ? t("kpi.empty") : fmt(value, digits)}
      </span>
      {unit && <span className="text-faint">{unit}</span>}
      {/* One point is no trend: nothing until there are two. */}
      {trend.length >= 2 && <Sparkline values={trend} label={t("kpi.trend", { kpi: label })} />}
    </span>
  );
}

function DockHeaderStatus() {
  const phase = useRunPhase();
  return (
    <>
      <ExperimentChip />
      <RunStatusIndicator phase={phase} />
      <ModelClock phase={phase} />
    </>
  );
}

/**
 * A dock tab's name: shown when the header has room, kept for screen readers when it does not,
 * so five tabs and the run status fit a 1024 px window without clipping the status.
 */
function TabLabel({ children }: { children: string }) {
  return <span className="sr-only @3xl/dockhead:not-sr-only">{children}</span>;
}

function DockTabs() {
  const tab = useUi((s) => s.dockTab);
  const setTab = useUi((s) => s.setDockTab);
  const { errors, warnings } = useProblemCounts();

  return (
    <Tabs<DockTab> value={tab} onValueChange={setTab} className="h-full">
      <div className="@container/dockhead flex h-10 min-w-0 shrink-0 items-center gap-2 pr-1.5 pl-2 hairline-b">
        <TabsList aria-label={t("dock.label")}>
          <Tab value="run">
            <Gauge />
            <TabLabel>{t("dock.run")}</TabLabel>
          </Tab>
          <Tab value="timeline">
            <ChartGantt />
            <TabLabel>{t("dock.timeline")}</TabLabel>
          </Tab>
          <Tab value="problems">
            <CircleAlert />
            <TabLabel>{t("dock.problems")}</TabLabel>
            {errors + warnings > 0 && (
              <Badge tone={errors ? "danger" : "warning"}>{errors ? errors : warnings}</Badge>
            )}
          </Tab>
          <Tab value="console">
            <TerminalSquare />
            <TabLabel>{t("dock.console")}</TabLabel>
          </Tab>
          <Tab value="agent">
            <Bot />
            <TabLabel>{t("dock.agent")}</TabLabel>
          </Tab>
        </TabsList>
        <div className="flex-1" />
        <DockHeaderStatus />
        <ConnectionIndicator />
        <ToggleDock />
      </div>
      <TabPanel value="run" className="@container overflow-auto">
        <PanelBoundary name="run">
          <RunCells />
        </PanelBoundary>
      </TabPanel>
      <TabPanel value="timeline" className="overflow-hidden">
        <PanelBoundary name="timeline">
          <Timeline />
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
    </Tabs>
  );
}
