import { Button, cx, Icon, Pressable, RunStatusGlyph, Tooltip, useToast } from "@torvel/ui";
import { type ReactNode, useEffect, useRef } from "react";
import type { ServerConnection } from "../../data/source.ts";
import { experimentInFlight } from "../../data/status-sets.ts";
import type { RunFailureReason } from "../../data/types.ts";
import { formatClock } from "../../lib/format.ts";
import { t } from "../../locales/t.ts";
import { retryConnection, useServerConnection } from "../../state/connection-store.ts";
import { type RunPhase, useRunPhase } from "../../state/run-phase.ts";
import { useRun } from "../../state/run-store.ts";
import { useUi } from "../../state/ui-store.ts";
import { useExperimentProgress } from "../experiments/progress-store.ts";

/** One line a user can act on for each way a run fails; the server's words stay in Console. */
export function failureSummary(reason: RunFailureReason): string {
  return t(`run.failure.${reason}`);
}

/** Opens Console in the expanded dock, where the full error is. */
export function showConsole(): void {
  useUi.getState().setDockTab("console");
}

/**
 * One width for every run status word ("Ready", "Running", "Finished"), so the clock and KPIs
 * beside it hold still as a run starts, pauses and ends. A failure spells out why instead.
 */
const STATUS_SLOT = "w-20 shrink-0 truncate";

/**
 * The run's status for the strip and the dock header: a run glyph and its word; a failed run adds
 * why and the way to the full message. With no run, "Ready", so the strip never reads empty.
 */
export function RunStatusIndicator({ phase }: { phase: RunPhase }) {
  switch (phase.kind) {
    case "idle":
      return (
        <span
          className={cx(STATUS_SLOT, "text-12 text-muted-foreground")}
          data-handle="dock:run-state"
          data-phase="idle"
        >
          {t("run.phase.idle")}
        </span>
      );
    case "starting":
    case "running":
    case "paused":
    case "finished":
    case "stopped": {
      const label = t(`run.phase.${phase.kind}`);
      return (
        <span
          className={cx(STATUS_SLOT, "flex items-center gap-1.5 text-12 text-muted-foreground")}
          data-handle="dock:run-state"
          data-phase={phase.kind}
        >
          <RunStatusGlyph status={phase.kind} label={label} />
          <span aria-hidden>{label}</span>
        </span>
      );
    }
    case "failed": {
      const label = t("run.phase.failed");
      const summary = failureSummary(phase.failure.reason);
      return (
        <span
          className="flex min-w-0 items-center gap-1.5 text-12"
          data-handle="dock:run-state"
          data-phase="failed"
        >
          <RunStatusGlyph status="failed" label={label} />
          <span className="shrink-0 text-danger">{label}</span>
          <Tooltip content={<span className="max-w-sm">{phase.failure.message}</span>} side="top">
            <span className="min-w-0 truncate text-muted-foreground" data-handle="dock:run-failure">
              {summary}
            </span>
          </Tooltip>
          <Button
            size="sm"
            variant="ghost"
            className="shrink-0"
            data-handle="dock:run-failure:console"
            onClick={showConsole}
          >
            {t("run.showInConsole")}
          </Button>
        </span>
      );
    }
  }
}

/** The sim clock (the model time readout), once a run exists. */
export function ModelClock({ phase }: { phase: RunPhase }) {
  const time = useRun((s) => s.slow?.time ?? 0);
  // Starting has no model time yet: the slot stays laid out, empty, so the clock appears in place.
  if (phase.kind === "starting")
    return (
      <span className="invisible shrink-0 font-mono text-12 tnum" aria-hidden>
        {formatClock(0)}
      </span>
    );
  // A run that failed before its first event has no time worth reading.
  if (phase.kind === "failed" && time === 0) return null;
  return (
    <Tooltip content={t("dock.modelTime")} side="top">
      <span className="shrink-0 font-mono text-12 text-fg tnum" data-handle="dock:clock">
        <span className="sr-only">{t("dock.modelTime")} </span>
        {formatClock(time)}
      </span>
    </Tooltip>
  );
}

/**
 * The local server link, in both dock states. Connected is the norm and shows nothing; every
 * other state is spelled out, the sample included, so it never passes for a saved project.
 */
export function ConnectionIndicator() {
  const state = useServerConnection();
  return <ConnectionView state={state} onRetry={retryConnection} />;
}

export function ConnectionView({
  state,
  onRetry,
}: {
  state: ServerConnection;
  onRetry: () => void;
}) {
  switch (state) {
    case "connected":
      return null;
    case "reconnecting":
      return (
        <ConnectionText
          state={state}
          className="text-warning"
          label={t("dock.connection.reconnecting")}
          hint={t("dock.connection.reconnectingHint")}
          icon={<Icon name="spinner" className="shrink-0 motion-safe:animate-spin" />}
        />
      );
    case "offline":
      return (
        <span className="flex shrink-0 items-center gap-1">
          <ConnectionText
            state={state}
            className="text-danger"
            label={t("dock.connection.offline")}
            hint={t("dock.connection.offlineHint")}
          />
          <Button size="sm" variant="ghost" data-handle="dock:connection:retry" onClick={onRetry}>
            <Icon name="rotate-cw" />
            {t("dock.connection.retry")}
          </Button>
        </span>
      );
    case "local":
      return (
        <ConnectionText
          state={state}
          className="text-muted-foreground"
          label={t("dock.connection.sample")}
          hint={t("dock.connection.sampleHint")}
        />
      );
  }
}

function ConnectionText({
  state,
  label,
  hint,
  className,
  icon,
}: {
  state: ServerConnection;
  label: string;
  hint: string;
  className: string;
  icon?: ReactNode;
}) {
  return (
    <Tooltip content={<span className="max-w-xs">{hint}</span>} side="top">
      <span
        className={cx("flex shrink-0 items-center gap-1.5 px-1 text-12", className)}
        data-handle="dock:connection"
        data-state={state}
        role="status"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: the hint is only reachable by focus
        tabIndex={0}
      >
        {icon}
        {label}
      </span>
    </Tooltip>
  );
}

/** A scenario comparison in flight, from anywhere: "Compare scenarios 12/30", opening the view. */
export function ExperimentChip() {
  const p = useExperimentProgress();
  if (!experimentInFlight(p)) return null;
  return (
    <Pressable
      variant="link"
      className="inline-grid shrink-0 text-12 text-muted-foreground tnum"
      data-handle="dock:experiment"
      data-status={p.status}
      onClick={() => useUi.getState().setTab("experiments")}
    >
      {/* Sized by the finished count, so "9/30" turning into "10/30" moves nothing. */}
      <span className="col-start-1 row-start-1">
        {t("dock.experiment", { done: p.completed, total: p.total })}
      </span>
      <span className="invisible col-start-1 row-start-1" aria-hidden>
        {t("dock.experiment", { done: p.total, total: p.total })}
      </span>
    </Pressable>
  );
}

/** Says once, as a toast, that the run failed and where to read why. */
export function useRunFailureToast(): void {
  const phase = useRunPhase();
  const toast = useToast();
  const shown = useRef(false);
  useEffect(() => {
    if (phase.kind !== "failed") {
      shown.current = false;
      return;
    }
    if (shown.current) return;
    shown.current = true;
    toast({
      id: "run-failed",
      title: t("run.phase.failed"),
      description: failureSummary(phase.failure.reason),
      actions: [
        {
          label: t("run.showInConsole"),
          onSelect: showConsole,
          handle: "toast:run-failed:console",
        },
      ],
    });
  }, [phase, toast]);
}
