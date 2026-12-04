import {
  Badge,
  Button,
  Icon,
  IconButton,
  Sparkline,
  Tab,
  TabPanel,
  Tabs,
  TabsList,
  Tooltip,
} from "@torvel/ui";
import { useEffect } from "react";
import { fmt } from "../../lib/format.ts";
import { timings } from "../../lib/timings.ts";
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
        icon={collapsed ? <Icon name="chevron-up" /> : <Icon name="chevron-down" />}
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
  // Laid out from the click on Run: values read "–" until the first frame, so nothing appears
  // later and pushes the strip.
  const kpis = phase.kind !== "idle" && phase.kind !== "failed";
  const finished = phase.kind === "finished";
  useEffect(() => {
    if (finished) timings.endAfterPaint("runResults");
  }, [finished]);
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
            {errors > 0 ? <Icon name="error" /> : <Icon name="warning" />}
            <span className="min-w-4 text-start tnum">{errors > 0 ? errors : warnings}</span>
          </Button>
        </Tooltip>
      )}
      {/* Everything that comes and goes sits left of Console, so Console, Agent and the toggle
          never move. */}
      <ConnectionIndicator />
      <Button
        size="sm"
        variant="ghost"
        data-handle="dock:strip:console"
        className="text-muted-foreground"
        onClick={() => setTab("console")}
      >
        <Icon name="console" />
        {t("dock.console")}
      </Button>
      <AgentShortcut onOpen={() => setTab("agent")} />
      <ToggleDock />
    </section>
  );
}

/**
 * Opens Agent activity; carries how many approvals wait on the user as a count over its corner,
 * so an approval arriving changes no width in the strip.
 */
function AgentShortcut({ onOpen }: { onOpen: () => void }) {
  const waiting = usePendingApprovals().count;
  const label = waiting === 0 ? t("dock.openAgent") : t("dock.agentWaiting", { count: waiting });
  return (
    <Tooltip content={label} side="top">
      <IconButton
        size="sm"
        label={label}
        data-handle="dock:strip:agent"
        data-waiting={waiting === 0 ? undefined : waiting}
        // Pending is amber everywhere (DESIGN.md Don't): never the violet of focus and selection.
        className={waiting === 0 ? "relative" : "relative text-warning"}
        icon={
          <>
            <Icon name="agent" />
            {waiting > 0 && (
              <span
                className="absolute -top-1 -right-1 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-warning px-0.5 font-mono text-11 leading-none text-bg tnum"
                aria-hidden
              >
                {waiting}
              </span>
            )}
          </>
        }
        onClick={onOpen}
      />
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
      {/* A fixed width: the value growing from 9.8 to 12.4 moves nothing after it. */}
      <span className="min-w-10 text-end font-mono text-fg tnum">
        {value === undefined ? t("kpi.empty") : fmt(value, digits)}
      </span>
      {unit && <span className="text-faint">{unit}</span>}
      {/* One point is no trend: its slot stays empty until there are two. */}
      {trend.length >= 2 ? (
        <Sparkline values={trend} label={t("kpi.trend", { kpi: label })} />
      ) : (
        <span className="h-4 w-16 shrink-0" aria-hidden />
      )}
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
            <Icon name="gauge" />
            <TabLabel>{t("dock.run")}</TabLabel>
          </Tab>
          <Tab value="timeline">
            <Icon name="timeline" />
            <TabLabel>{t("dock.timeline")}</TabLabel>
          </Tab>
          <Tab value="problems">
            <Icon name="alert" />
            <TabLabel>{t("dock.problems")}</TabLabel>
            {errors + warnings > 0 && (
              <Badge tone={errors ? "danger" : "warning"}>{errors ? errors : warnings}</Badge>
            )}
          </Tab>
          <Tab value="console">
            <Icon name="console" />
            <TabLabel>{t("dock.console")}</TabLabel>
          </Tab>
          <Tab value="agent">
            <Icon name="agent" />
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
          <AgentFeed />
        </PanelBoundary>
      </TabPanel>
    </Tabs>
  );
}
