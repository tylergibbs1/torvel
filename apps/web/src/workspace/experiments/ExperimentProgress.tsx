import { Button, cx, type RunGlyph, RunStatusGlyph, Working } from "@torvel/ui";
import { type ReactNode, useEffect, useState } from "react";
import { experimentInFlight } from "../../data/status-sets.ts";
import type { ArmProgress, ExperimentProgress, Scenario } from "../../data/types.ts";
import { t } from "../../locales/t.ts";
import { useUi } from "../../state/ui-store.ts";
import { formatSpan, ticks, timing } from "./progress.ts";

/**
 * The Replications card: one bucketed meter per scenario and one status line for the whole job.
 * Every status renders its own line; the meters are the same in all of them.
 */
export function ExperimentProgressCard({
  progress,
  idle,
  nameOf,
}: {
  progress: ExperimentProgress;
  /** The draft's scenarios and replications, for the empty meters before any job exists. */
  idle: {
    readonly scenarios: readonly Pick<Scenario, "id" | "name">[];
    readonly replications: number;
  };
  nameOf: (scenario: string) => string;
}) {
  // A job's meters are its own arms, whatever the draft says now.
  const arms = progress.status === "idle" ? null : progress.arms;
  const replications =
    progress.status === "idle" ? idle.replications : progress.settings.replications;
  const scenarios =
    progress.status === "idle"
      ? idle.scenarios
      : progress.settings.scenarios.map((id) => ({ id, name: nameOf(id) }));
  return (
    <section aria-labelledby="exp-progress" className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <h3 id="exp-progress" className="text-13 font-medium">
          {t("experiments.progressTitle")}
        </h3>
        {progress.status === "running" && (
          <span className="text-12 text-faint tnum" data-handle="experiments:workers">
            {t("experiments.workers", { count: progress.workers })}
          </span>
        )}
      </div>
      <div
        className="flex flex-col gap-3 surface-card p-4"
        data-handle="experiments:progress"
        data-status={progress.status}
      >
        {scenarios.map((s) => {
          const arm: ArmProgress = arms?.find((a) => a.scenario === s.id) ?? {
            scenario: s.id,
            done: 0,
            total: replications,
          };
          return <ArmRow key={s.id} name={s.name} arm={arm} />;
        })}
        <StatusLine progress={progress} />
      </div>
    </section>
  );
}

function ArmRow({ name, arm }: { name: string; arm: ArmProgress }) {
  return (
    <div className="grid grid-cols-[minmax(0,--spacing(45))_1fr_--spacing(16)] items-center gap-4">
      <span className="truncate text-13" title={name}>
        {name}
      </span>
      <div
        className="flex h-3 gap-0.5"
        role="progressbar"
        aria-label={t("experiments.progressOf", { name })}
        aria-valuemin={0}
        aria-valuemax={arm.total}
        aria-valuenow={arm.done}
        aria-valuetext={t("experiments.progressValue", { done: arm.done, count: arm.total })}
      >
        {ticks(arm.done, arm.total).map((fill, i) => (
          <span
            // biome-ignore lint/suspicious/noArrayIndexKey: ticks are positional
            key={i}
            className="relative flex-1 overflow-hidden rounded-meter bg-surface-3"
          >
            <span
              className="absolute inset-y-0 left-0 bg-muted-foreground transition-[width] duration-150 ease-out"
              style={{ width: `${Math.round(fill * 100)}%` }}
            />
          </span>
        ))}
      </div>
      <span className="text-right font-mono text-12 text-muted-foreground tnum">
        {arm.done}/{arm.total}
      </span>
    </div>
  );
}

/** Re-renders every second while `on`, so elapsed time and the ETA move. */
function useNow(on: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [on]);
  return now;
}

/** One line for the job: what is happening, how far, how long. */
export function StatusLine({ progress }: { progress: ExperimentProgress }) {
  const now = useNow(experimentInFlight(progress));
  const time = timing(progress, now);
  const elapsed = time === null ? "" : formatSpan(time.elapsedMs);
  const line = (
    /** "working": still going with no count to show (summarizing). */
    glyph: RunGlyph | "working" | null,
    text: string,
    tone = "text-muted-foreground",
    action: ReactNode = null,
  ) => (
    <div
      className="flex min-h-7 items-center justify-between gap-3 pt-1 text-12"
      data-handle="experiments:status"
      data-status={progress.status}
      role="status"
    >
      <span className={cx("flex min-w-0 items-center gap-1.5", tone)}>
        {glyph === "working" ? (
          <Working label={t(`experiments.state.${progress.status}`)} />
        ) : (
          glyph && (
            <RunStatusGlyph status={glyph} label={t(`experiments.state.${progress.status}`)} />
          )
        )}
        <span className="min-w-0 text-pretty tnum">{text}</span>
      </span>
      {action}
    </div>
  );
  switch (progress.status) {
    case "idle":
      return line(null, t("experiments.statusIdle"));
    case "starting":
      return line("starting", t("experiments.statusStarting"));
    case "running": {
      const left = time?.remainingMs ?? null;
      return line(
        "running",
        left === null
          ? t("experiments.statusRunning", {
              done: progress.completed,
              count: progress.total,
              elapsed,
            })
          : t("experiments.statusRunningEta", {
              done: progress.completed,
              count: progress.total,
              elapsed,
              left: formatSpan(left),
            }),
      );
    }
    case "summarizing":
      return line("working", t("experiments.statusSummarizing", { count: progress.total }));
    case "completed":
      return line(
        "finished",
        t("experiments.statusCompleted", { count: progress.total, elapsed }),
        "text-muted-foreground",
        <Button
          size="sm"
          variant="secondary"
          onClick={() => useUi.getState().setTab("results")}
          data-handle="experiments:open-results"
        >
          {t("experiments.openResults")}
        </Button>,
      );
    case "cancelled":
      return line(
        "stopped",
        t(
          progress.partialResults
            ? "experiments.statusCancelledPartial"
            : "experiments.statusCancelled",
          {
            done: progress.completed,
            count: progress.total,
          },
        ),
        "text-muted-foreground",
        progress.partialResults ? (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => useUi.getState().setTab("results")}
            data-handle="experiments:open-results"
          >
            {t("experiments.openResults")}
          </Button>
        ) : null,
      );
    case "failed":
      return line(
        "failed",
        progress.message === ""
          ? t("experiments.statusFailedBare", { done: progress.completed, count: progress.total })
          : t("experiments.statusFailed", { message: progress.message }),
        "text-danger",
      );
  }
}
