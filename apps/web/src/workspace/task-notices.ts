import { type NoticeOutcome, showTaskNotice } from "@torvel/ui";
import type { WorkspaceSource } from "../data/source.ts";
import type { AgentActivity, ExperimentProgress, RunStatus } from "../data/types.ts";
import { t } from "../locales/t.ts";
import { panelCollapsed } from "../state/panels.ts";
import { useRun } from "../state/run-store.ts";
import { useUi, type WorkspaceTab } from "../state/ui-store.ts";
import { lowerFirst, summaryText } from "./agent/activity-summary.ts";
import { formatSpan } from "./experiments/progress.ts";

/**
 * Background completion notices: a job the user is not watching ended (an experiment, a long
 * simulation run, an agent's edit that did not ask). One line, an outcome shape and one next
 * step. Nothing is said for what the user did themselves or is already looking at.
 */

/** Where the notice's one action leads. */
export type NoticeTarget = "results" | "experiment" | "run" | "agent";

export interface Notice {
  readonly outcome: NoticeOutcome;
  readonly title: string;
  readonly note?: string;
  readonly action: NoticeTarget | null;
}

const inFlight = (p: ExperimentProgress) =>
  p.status === "starting" || p.status === "running" || p.status === "summarizing";

/** What to say when an experiment moves from `prev` to `next`; null when nothing ended. */
export function experimentNotice(
  prev: ExperimentProgress,
  next: ExperimentProgress,
): Notice | null {
  if (!inFlight(prev)) return null;
  switch (next.status) {
    case "completed":
      return {
        outcome: "finished",
        title: t("notice.experimentFinished"),
        note: t("notice.replicationsIn", {
          count: next.completed,
          elapsed: formatSpan(next.finishedAt - next.startedAt),
        }),
        action: "results",
      };
    case "cancelled":
      // Stopped from the Experiments view is the user's own act; one an agent stopped is news.
      return {
        outcome: "stopped",
        title: t("notice.experimentStopped"),
        action: next.partialResults ? "results" : null,
      };
    case "failed":
      return { outcome: "failed", title: t("notice.experimentFailed"), action: "experiment" };
    default:
      return null;
  }
}

/**
 * Whether the end of an experiment is already on screen: Experiments shows its status line and
 * Results its outcome in place, so neither needs a notice (nor an "Open results" over itself).
 */
export const experimentInView = (tab: WorkspaceTab): boolean =>
  tab === "experiments" || tab === "results";

/** A run shorter than this was watched start to end: it needs no notice. */
export const LONG_RUN_MS = 10_000;

/** What to say when a run ends on its own after `elapsedMs` of wall time; a cancel is the user's. */
export function runNotice(
  prev: RunStatus | null,
  next: RunStatus | null,
  elapsedMs: number,
): Notice | null {
  if (prev !== "running" && prev !== "paused") return null;
  if (elapsedMs < LONG_RUN_MS) return null;
  const note = t("notice.took", { elapsed: formatSpan(elapsedMs) });
  if (next === "completed")
    return { outcome: "finished", title: t("notice.runFinished"), note, action: "run" };
  if (next === "failed")
    return { outcome: "failed", title: t("notice.runFailed"), note, action: "run" };
  return null;
}

/**
 * Edits agents applied without asking, since the last call, one notice per agent. An entry that
 * waited for approval names it (`approvalId`): the user decided it, so it is never announced back.
 * The first call only records what is there, so history is never re-announced.
 */
export function agentNotices(): (
  feed: readonly AgentActivity[],
) => (Notice & { readonly agent: string })[] {
  let seen: Set<string> | null = null;
  return (feed) => {
    const fresh = seen === null ? [] : feed.filter((a) => !seen?.has(a.id));
    seen = new Set([...(seen ?? []), ...feed.map((a) => a.id)]);
    const byAgent = new Map<string, AgentActivity[]>();
    for (const a of [...fresh].reverse()) {
      if (a.approvalId !== null || a.status !== "applied" || a.diff.length === 0) continue;
      byAgent.set(a.agent, [...(byAgent.get(a.agent) ?? []), a]);
    }
    return [...byAgent].map(([agent, items]) => ({
      agent,
      outcome: "finished",
      // One short line: the toast is narrow, and a note after the title would be cut off.
      title: t("notice.agentDid", { agent, what: lowerFirst(summaryText(items, "done")) }),
      action: "agent",
    }));
  };
}

const ACTION_LABEL = {
  results: "experiments.openResults",
  experiment: "notice.openExperiment",
  run: "notice.showRun",
  agent: "approval.review",
} as const;

function go(target: NoticeTarget) {
  const ui = useUi.getState();
  if (target === "results") ui.setTab("results");
  else if (target === "experiment") ui.setTab("experiments");
  else ui.setDockTab(target);
}

function raise(id: string, n: Notice) {
  showTaskNotice({
    id,
    outcome: n.outcome,
    outcomeLabel: t(`notice.outcome.${n.outcome}`),
    title: n.title,
    ...(n.note === undefined ? {} : { note: n.note }),
    ...(n.action === null
      ? {}
      : {
          action: {
            label: t(ACTION_LABEL[n.action]),
            handle: `notice:${n.action}`,
            onSelect: () => go(n.action ?? "run"),
          },
        }),
  });
}

const dockShows = (tab: "run" | "agent") => {
  const ui = useUi.getState();
  return ui.dockTab === tab && !panelCollapsed(ui.panels, "dock");
};

/** Raises notices for jobs that end out of view. Returns the unsubscribe. */
export function wireTaskNotices(source: WorkspaceSource): () => void {
  let experiment: ExperimentProgress = { status: "idle" };
  const offExperiment = source.subscribeExperiment((next) => {
    const n = experimentNotice(experiment, next);
    experiment = next;
    if (n !== null && !experimentInView(useUi.getState().tab)) raise("notice-experiment", n);
  });

  let run: RunStatus | null = useRun.getState().slow?.status ?? null;
  let runStarted = 0;
  const offRun = useRun.subscribe((s) => {
    const next = s.slow?.status ?? null;
    if (next === run) return;
    if (next === "running" && run !== "paused") runStarted = Date.now();
    const n = runNotice(run, next, Date.now() - runStarted);
    run = next;
    if (n !== null && !dockShows("run")) raise("notice-run", n);
  });

  const agents = source.agents;
  const nextAgent = agentNotices();
  const offAgents =
    agents === null
      ? () => {}
      : agents.subscribeActivity((feed) => {
          for (const n of nextAgent(feed))
            if (!dockShows("agent")) raise(`notice-agent-${n.agent}`, n);
        });

  return () => {
    offExperiment();
    offRun();
    offAgents();
  };
}
