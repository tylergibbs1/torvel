import type { Dashboard, DashboardInput, Model } from "@torvel/contracts";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Icon,
  Menu,
  Select,
  SwapLabel,
} from "@torvel/ui";
import { useState } from "react";
import type { RunAnalysis, RunEntry } from "../../../data/analysis.ts";
import { source } from "../../../data/source.ts";
import { isLiveStatus } from "../../../data/status-sets.ts";
import { t } from "../../../locales/t.ts";
import { useModelStore } from "../../../state/model-store.ts";
import { useRunStatus } from "../../../state/run-store.ts";
import { Bone } from "../../skeletons.tsx";
import { canSeek } from "../../timeline/timeline-store.ts";
import { ChartDialog } from "./ChartDialog.tsx";
import { DashboardTile, tileTitle } from "./DashboardTile.tsx";
import {
  type Item,
  moved,
  newDashboard,
  withChart,
  withEdited,
  withoutChart,
  withWidth,
} from "./edits.ts";
import { LIVE_RUN, useLiveRun } from "./live.ts";
import {
  chooseDashboard,
  chooseRun,
  type Load,
  reloadDashboards,
  removeDashboard,
  runForDashboards,
  saveDashboard,
  useDashboards,
  useFollowDashboards,
} from "./store.ts";

/**
 * Results' dashboards: charts of a stored run's datasets and key results, arranged by the user and
 * saved with the project. Every edit is a results.dashboard_* command and one undo step.
 */
export function DashboardsSection() {
  return (
    <section
      aria-labelledby="dashboards-title"
      className="flex flex-col gap-3"
      data-handle="dashboards"
    >
      <div className="flex flex-col gap-1">
        <h3 id="dashboards-title" className="text-15 font-semibold">
          {t("dashboards.title")}
        </h3>
        <p className="text-13 text-pretty text-muted-foreground">{t("dashboards.description")}</p>
      </div>
      {source.analysis === null ? <Offline /> : <Online />}
    </section>
  );
}

function Offline() {
  return (
    <p className="text-13 text-pretty text-faint" data-handle="dashboards:offline">
      {t("dashboards.offline")}
    </p>
  );
}

function Online() {
  useFollowDashboards();
  const project = useDashboards((s) => s.project);
  const runs = useDashboards((s) => s.runs);
  if (project.kind === "failed" || runs.kind === "failed") {
    const message =
      project.kind === "failed" ? project.message : runs.kind === "failed" ? runs.message : "";
    return <Failed title={t("dashboards.failed")} message={message} />;
  }
  if (project.kind === "loading" || runs.kind === "loading") return <Loading />;
  return <Ready project={project.value} runs={runs.value} />;
}

function Failed({ title, message }: { title: string; message: string }) {
  return (
    <Alert variant="destructive" data-handle="dashboards:failed">
      <Icon name="error" />
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription className="flex flex-col items-start gap-2">
        <span>{message}</span>
        <Button size="sm" onClick={() => void reloadDashboards()}>
          {t("dashboards.retry")}
        </Button>
      </AlertDescription>
    </Alert>
  );
}

/** The toolbar and one row of tiles, at the sizes the real ones take. */
function Loading() {
  return (
    <div
      className="flex flex-col gap-3"
      aria-busy="true"
      aria-label={t("view.loading")}
      role="status"
    >
      <div className="flex flex-wrap items-center gap-2">
        <Bone className="h-7 w-48" />
        <Bone className="h-7 w-64" />
        <div className="ml-auto flex gap-2">
          <Bone className="h-7 w-28" />
          <Bone className="h-7 w-28" />
          <Bone className="h-7 w-9" />
        </div>
      </div>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        <Bone className="h-64 md:col-span-3" />
      </div>
    </div>
  );
}

function Ready({
  project,
  runs,
}: {
  project: { dashboards: readonly Dashboard[]; model: Model };
  runs: readonly RunEntry[];
}) {
  const store = useModelStore();
  const chosen = useDashboards((s) => s.dashboardId);
  const runId = useDashboards((s) => s.runId);
  const run = useDashboards((s) => s.run);
  const running = useDashboards((s) => s.running);
  const runFailed = useDashboards((s) => s.runFailed);
  const view = useDashboards((s) => s.view);
  // The run under way is offered while the timeline has one; it is shown at first while it runs.
  const status = useRunStatus();
  const liveOffered = canSeek(status);
  const showLive = liveOffered && (view === "live" || (view === "auto" && isLiveStatus(status)));
  const live = useLiveRun(showLive);
  const drawn: Load<RunAnalysis> | null = showLive
    ? live === null
      ? { kind: "loading" }
      : { kind: "ready", value: live }
    : run;
  const runItems = [
    ...(liveOffered ? [{ value: LIVE_RUN, label: t("dashboards.liveRun") }] : []),
    ...runs.map((r) => ({ value: r.runId, label: runLabel(r) })),
  ];
  const shownRun = showLive ? LIVE_RUN : runId;
  // The chart dialog: adding one, or editing the item it holds.
  const [dialog, setDialog] = useState<{ readonly item?: Item } | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  const dashboard = project.dashboards.find((d) => d.id === chosen) ?? project.dashboards[0];

  const save = async (next: DashboardInput, label: string) => {
    const reason = await saveDashboard(store, next, label);
    setRefused(reason);
    return reason;
  };
  const create = async () => {
    const next = newDashboard(project.dashboards);
    if ((await save(next, t("dashboards.step.create", { name: next.name }))) === null)
      chooseDashboard(next.id);
  };

  const runButton = (
    <Button
      size="md"
      variant="secondary"
      onClick={() => void runForDashboards()}
      disabled={running}
      data-handle="dashboards:run"
    >
      <Icon name={running ? "spinner" : "play"} />
      <SwapLabel
        labels={{ idle: t("dashboards.run"), running: t("dashboards.running") }}
        show={running ? "running" : "idle"}
      />
    </Button>
  );

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2" data-handle="dashboards:toolbar">
        {project.dashboards.length > 0 && dashboard !== undefined && (
          <Select
            value={dashboard.id as string}
            onValueChange={chooseDashboard}
            aria-label={t("dashboards.dashboardPicker")}
            data-handle="dashboards:picker"
            className="w-48"
            items={project.dashboards.map((d) => ({ value: d.id as string, label: d.name }))}
          />
        )}
        {shownRun !== null && (
          <Select
            value={shownRun}
            onValueChange={chooseRun}
            aria-label={t("dashboards.runPicker")}
            data-handle="dashboards:run-picker"
            className="w-64"
            items={runItems}
          />
        )}
        <div className="ml-auto flex items-center gap-2">
          {runButton}
          {dashboard !== undefined && (
            <Button
              size="md"
              variant="secondary"
              onClick={() => setDialog({})}
              data-handle="dashboards:add"
            >
              <Icon name="plus" />
              {t("dashboards.add")}
            </Button>
          )}
          <Menu
            align="end"
            trigger={
              <Button size="md" variant="secondary" data-handle="dashboards:more">
                <Icon name="more" />
                <span className="sr-only">{t("dashboards.more")}</span>
              </Button>
            }
            entries={[
              {
                label: t("dashboards.new"),
                icon: <Icon name="plus" />,
                onSelect: () => void create(),
              },
              ...(dashboard === undefined
                ? []
                : [
                    { kind: "separator" as const },
                    {
                      label: t("dashboards.remove"),
                      icon: <Icon name="trash" />,
                      danger: true,
                      onSelect: () =>
                        void removeDashboard(store, dashboard.id, dashboard.name).then(setRefused),
                    },
                  ]),
            ]}
          />
        </div>
      </div>
      {runFailed !== null && <Failed title={t("dashboards.runFailed")} message={runFailed} />}
      {refused !== null && (
        <p role="alert" className="text-12 text-danger" data-handle="dashboards:refused">
          {refused}
        </p>
      )}
      {dashboard === undefined ? (
        <Empty
          text={runs.length === 0 ? t("dashboards.emptyNoRuns") : t("dashboards.empty")}
          action={
            <Button
              size="md"
              variant="primary"
              onClick={() => void create()}
              data-handle="dashboards:create"
            >
              <Icon name="plus" />
              {t("dashboards.new")}
            </Button>
          }
        />
      ) : (
        <Tiles
          dashboard={dashboard}
          model={project.model}
          run={drawn}
          hasRuns={runs.length > 0 || showLive}
          save={save}
          onEdit={(item) => setDialog({ item })}
        />
      )}
      {dialog !== null && dashboard !== undefined && (
        <ChartDialog
          model={project.model}
          {...(dialog.item === undefined ? {} : { initial: dialog.item })}
          onClose={() => setDialog(null)}
          onSave={(draft) =>
            dialog.item === undefined
              ? save(
                  withChart(dashboard, draft),
                  t("dashboards.step.add", { name: dashboard.name }),
                )
              : save(
                  withEdited(dashboard, dialog.item.id, draft),
                  t("dashboards.step.editChart", { name: tileTitle(dialog.item, project.model) }),
                )
          }
        />
      )}
    </div>
  );
}

function runLabel(r: RunEntry): string {
  const at = new Date(r.createdAt);
  const time = Number.isNaN(at.getTime())
    ? r.createdAt
    : at.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  return t("dashboards.runOption", { scenario: r.scenario, time });
}

function Empty({ text, action }: { text: string; action?: React.ReactNode }) {
  return (
    <div
      className="flex flex-col items-start gap-3 surface-card p-6"
      data-handle="dashboards:empty"
    >
      <p className="max-w-xl text-13 text-pretty text-muted-foreground">{text}</p>
      {action}
    </div>
  );
}

function Tiles({
  dashboard,
  model,
  run,
  hasRuns,
  save,
  onEdit,
}: {
  dashboard: Dashboard;
  model: Model;
  run: Load<RunAnalysis> | null;
  hasRuns: boolean;
  save: (next: DashboardInput, label: string) => Promise<string | null>;
  onEdit: (item: Item) => void;
}) {
  if (dashboard.items.length === 0) return <Empty text={t("dashboards.emptyItems")} />;
  if (!hasRuns || run === null) return <Empty text={t("dashboards.noRuns")} />;
  if (run.kind === "failed")
    return <Failed title={t("dashboards.runReadFailed")} message={run.message} />;
  const label = t("dashboards.step.edit", { name: dashboard.name });
  return (
    <div
      className="grid grid-cols-1 gap-3 md:grid-cols-3"
      data-handle={`dashboards:grid:${dashboard.id}`}
      aria-busy={run.kind === "loading"}
    >
      {dashboard.items.map((item, i) =>
        run.kind === "loading" ? (
          <Bone
            key={item.id}
            className={
              item.width === 3
                ? "h-64 md:col-span-3"
                : item.width === 2
                  ? "h-64 md:col-span-2"
                  : "h-64"
            }
          />
        ) : (
          <DashboardTile
            key={item.id}
            item={item}
            index={i}
            count={dashboard.items.length}
            model={model}
            run={run.value}
            actions={{
              edit: () => onEdit(item),
              setWidth: (w) => void save(withWidth(dashboard, item.id, w), label),
              move: (by) => void save(moved(dashboard, item.id, by), label),
              remove: () =>
                void save(
                  withoutChart(dashboard, item.id),
                  t("dashboards.step.removeChart", { name: tileTitle(item, model) }),
                ),
            }}
          />
        ),
      )}
    </div>
  );
}
