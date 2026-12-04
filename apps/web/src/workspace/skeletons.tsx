import { cx, DockSeparator, FloatingDock } from "@torvel/ui";
import { Fragment, type ReactNode } from "react";
import { experimentInFlight } from "../data/status-sets.ts";
import { t } from "../locales/t.ts";
import { useModel } from "../state/model-store.ts";
import { parameterRows } from "./experiments/parameter-rows.ts";
import { useExperimentProgress } from "./experiments/progress-store.ts";
import { useExperimentResults } from "./results/results-store.ts";

/**
 * Loading placeholders for lazy tabs. Each mirrors the structure of the view it stands in for
 * (same container, header, sections and sizes), so the view replaces it without a layout jump.
 */

/** A static placeholder block: calm by default, so no pulse (docs/audits/inspo.md §1.0). */
export function Bone({ className }: { className?: string }) {
  return <div className={cx("rounded-control bg-surface-2", className)} />;
}

function Busy({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div className={className} aria-busy="true" aria-label={t("view.loading")} role="status">
      {children}
    </div>
  );
}

/**
 * A floating dock's shape, where OverlayLayout puts the dock (bottom centre): its groups of
 * 28 px buttons with separators between, in the kit's own dock. `groups` counts the buttons of
 * each group of the view's real dock; `pnpm check:layout-shift` fails when they drift apart.
 */
function DockBones({ groups }: { groups: readonly number[] }) {
  return (
    <div className="absolute inset-x-0 bottom-3 flex justify-center" aria-hidden>
      <FloatingDock label="">
        {groups.map((count, g) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: positional placeholders
          <Fragment key={g}>
            {g > 0 && <DockSeparator />}
            {Array.from({ length: count }, (_, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: positional placeholders
              <span key={i} className="size-7 shrink-0" />
            ))}
          </Fragment>
        ))}
      </FloatingDock>
    </div>
  );
}

/**
 * LayoutView: edge rulers and the plan dock (zoom and fit, then colour, labels, split, keys).
 * The floor's size comes from fitting the layout, so it arrives with the view.
 */
export function LayoutSkeleton() {
  return (
    <Busy className="absolute inset-0 bg-bg">
      <div className="absolute inset-x-0 top-0 h-4.5 bg-bg" />
      <div className="absolute inset-y-0 left-0 w-7 bg-bg" />
      <DockBones groups={[4, 4]} />
    </Busy>
  );
}

/** ThreeView: a full-bleed canvas with the scene dock (camera, display, split and keys). */
export function ThreeSkeleton() {
  return (
    <Busy className="absolute inset-0 bg-bg">
      <DockBones groups={[6, 5, 2]} />
    </Busy>
  );
}

function ViewHeader({ actions }: { actions: number }) {
  return (
    <div className="flex items-start justify-between gap-6">
      <div className="flex flex-col gap-2">
        <Bone className="h-6 w-48" />
        <Bone className="h-4 w-96" />
      </div>
      <div className="flex shrink-0 gap-2">
        {Array.from({ length: actions }, (_, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: positional placeholders
          <Bone key={i} className="h-7 w-24" />
        ))}
      </div>
    </div>
  );
}

function TableBones({ rows }: { rows: number }) {
  return (
    <div className="overflow-hidden surface-card">
      <div className="flex h-8 items-center px-3 hairline-b">
        <Bone className="h-3 w-32" />
      </div>
      {Array.from({ length: rows }, (_, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: positional placeholders
        <div key={i} className="flex h-8 items-center gap-6 px-3 hairline-b last:shadow-none">
          <Bone className="h-3 w-40" />
          <Bone className="h-3 w-24" />
          <Bone className="h-3 w-24" />
        </div>
      ))}
    </div>
  );
}

/** One line of text in a given leading: the bone sits inside the line box, as glyphs do. */
function Line({ className, width }: { className: string; width: string }) {
  return (
    <div className={cx("flex items-center", className)}>
      <Bone className={cx("h-3", width)} />
    </div>
  );
}

/**
 * ExperimentsView as it opens: the title (and the intro until a first experiment), the run
 * button, the folded settings card, the parameter table with one row per changed parameter, and
 * a progress row per scenario. Counts come from the model, which is already loaded.
 */
export function ExperimentsSkeleton() {
  const scenarios = useModel((s) => s.project.scenarios);
  const results = useExperimentResults();
  const progress = useExperimentProgress();
  const firstVisit = results === null && progress.status === "idle";
  const rows = parameterRows(scenarios, () => null).length;
  return (
    <Busy className="mx-auto flex max-w-5xl flex-col gap-6 px-8 py-6">
      <div className="flex items-start justify-between gap-6">
        <div className="flex flex-col gap-1">
          <Line className="h-7" width="w-48" />
          {firstVisit && (
            <div className="flex flex-col">
              <Line className="h-5" width="w-160" />
              <Line className="h-5" width="w-120" />
            </div>
          )}
        </div>
        <Bone className="h-8 w-60" />
      </div>
      <div className="flex flex-col gap-3 surface-card p-4">
        <div className="flex h-6 items-center gap-3">
          <Bone className="h-3 w-24" />
          <Bone className="h-3 w-72" />
        </div>
      </div>
      <div className="flex flex-col gap-2">
        <Line className="h-5" width="w-28" />
        <TableBones rows={rows} />
      </div>
      <div className="flex flex-col gap-2">
        <Line className="h-5" width="w-28" />
        <div className="flex flex-col gap-3 surface-card p-4">
          {scenarios.map((s) => (
            <Line key={s.id} className="h-5" width="w-full" />
          ))}
          <Line className="min-h-7 pt-1" width="w-80" />
        </div>
      </div>
    </Busy>
  );
}

/**
 * ResultsView: before any experiment finished, the title, what is happening and the way to
 * Experiments (with the results' shape while one runs); after, the verdict heading and the body.
 */
export function ResultsSkeleton() {
  const results = useExperimentResults();
  const progress = useExperimentProgress();
  if (results === null)
    return (
      <Busy className="mx-auto flex max-w-6xl flex-col gap-6 px-8 py-6">
        <div className="flex flex-col items-start gap-3">
          <Line className="h-7" width="w-33" />
          <Line className="h-5" width="w-133" />
          {!experimentInFlight(progress) && <Bone className="h-7 w-34" />}
        </div>
        {experimentInFlight(progress) && <ResultsBodySkeleton />}
      </Busy>
    );
  return (
    <Busy className="mx-auto flex max-w-6xl flex-col gap-6 px-8 py-6">
      <ViewHeader actions={1} />
      <ResultsBodySkeleton />
    </Busy>
  );
}

/**
 * The shape results take when they arrive: the objective's KPI card, the other KPIs' cards
 * (three), the method note and the folded Details. `arms` is the scenario count, one row each.
 */
export function ResultsBodySkeleton({ arms = 2 }: { arms?: number }) {
  return (
    <div className="flex flex-col gap-6" aria-hidden>
      <KpiCardBones lead arms={arms} />
      <div className="flex flex-col gap-2">
        <Line className="h-5" width="w-24" />
        <div className="flex flex-col gap-3">
          {Array.from({ length: 3 }, (_, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: positional placeholders
            <KpiCardBones key={i} arms={arms} />
          ))}
        </div>
      </div>
      <div className="flex max-w-3xl flex-col gap-1">
        <Line className="h-4" width="w-full" />
        <Line className="h-4" width="w-1/2" />
      </div>
      <Bone className="h-8 w-24" />
    </div>
  );
}

/** One KPI card of the results: its name and goal, the column header, a row per scenario. */
function KpiCardBones({ lead = false, arms }: { lead?: boolean; arms: number }) {
  return (
    <div className="flex flex-col surface-card">
      <div className="flex items-center justify-between px-4 pt-3 pb-1">
        <Line className={lead ? "h-6" : "h-5"} width="w-32" />
        <Bone className="h-3 w-24" />
      </div>
      <div className="flex h-8 items-center px-4 hairline-b">
        <Bone className="h-3 w-16" />
      </div>
      {Array.from({ length: Math.max(1, arms) }, (_, i) => (
        <div
          // biome-ignore lint/suspicious/noArrayIndexKey: positional placeholders
          key={i}
          className={cx("flex items-center gap-4 px-4", lead ? "h-10" : "h-8")}
        >
          <Bone className="h-3 w-44" />
          <Bone className="h-1 flex-1" />
          <Bone className="h-3 w-24" />
        </div>
      ))}
    </div>
  );
}

/** AgentFeed: rows of time, command and summary. */
export function AgentFeedSkeleton() {
  return (
    <Busy className="flex flex-col">
      {/* The feed's list, with rows laid out as FeedRows lays a one-line entry out, enough to
          fill the dock: how many entries there are is not known until they arrive. */}
      <div className="flex flex-col">
        {Array.from({ length: 6 }, (_, i) => (
          <div
            // biome-ignore lint/suspicious/noArrayIndexKey: positional placeholders
            key={i}
            className="grid grid-cols-[--spacing(16)_1fr] items-start gap-3 px-3 py-2 hairline-b"
          >
            <Line className="h-4.5" width="w-12" />
            {/* The agent name and summary sit 1px down (pt-px), as in the row. */}
            <div className="box-content flex h-4.5 items-center gap-2 pt-px">
              <Bone className="h-3 w-20" />
              <Bone className="h-3 w-48" />
            </div>
          </div>
        ))}
      </div>
    </Busy>
  );
}

/**
 * DynamicsView: the bar with the pane switch and Run, then the diagram with its side panel.
 * The diagram itself arrives with the document.
 */
export function DynamicsSkeleton() {
  return (
    <Busy className="absolute inset-0 flex flex-col bg-bg">
      <div className="flex h-10 shrink-0 items-center gap-3 bg-surface-1 px-3 hairline-b">
        <Bone className="h-7 w-64" />
        <span className="flex-1" />
        <span className="w-28" />
        <Bone className="h-7 w-16" />
      </div>
      <div className="flex min-h-0 flex-1">
        <div className="flex-1" />
        <div className="w-80 shrink-0 bg-surface-1 hairline-l" />
      </div>
    </Busy>
  );
}
