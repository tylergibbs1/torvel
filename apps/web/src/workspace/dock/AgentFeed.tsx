import { AskCard, Badge, Button, Icon, type Step, StepGroup, useToast } from "@torvel/ui";
import { useEffect, useMemo, useState } from "react";
import { source } from "../../data/source.ts";
import type { AgentActivity } from "../../data/types.ts";
import { type PlainMessageId, t } from "../../locales/t.ts";
import { reloadAgentActivity, useAgentFeed } from "../../state/agent-store.ts";
import { useModelStore } from "../../state/model-store.ts";
import {
  type ActivityGroup,
  askQuestion,
  groupActivity,
  groupItems,
  isWorking,
  rowSummary,
  rowTitle,
  STEP_OUTCOME_LABEL,
  stepsOf,
  TRANSACTION_GAP_MS,
  touchedBlocks,
  unusualScope,
} from "../agent/activity-summary.ts";
import { agentFailure, decideAll, undoAll } from "../agent/agent-actions.ts";
import { DiffList } from "../agent/DiffList.tsx";
import { showOnCanvas } from "../agent/focus.ts";
import { usePendingApprovals } from "../agent/pending.ts";
import { ScopeChip } from "../agent/ScopeChip.tsx";
import { AgentFeedSkeleton } from "../skeletons.tsx";

/** Settled rows shown before the rest fold behind "N earlier". */
const SHOWN_SETTLED = 12;

/**
 * Agent activity: one row per agent transaction with a one-line summary ("Changed 3 blocks ·
 * Ran 1 experiment"), details behind a disclosure. Approvals waiting on the user come first,
 * dashed, with their diff open, under a bar that decides them all at once.
 */
export function AgentFeed() {
  const feed = useAgentFeed();
  switch (feed.kind) {
    case "loading":
      return <AgentFeedSkeleton />;
    case "failed":
      return <FailedFeed />;
    case "ready":
      return <FeedRows feed={feed.activity} />;
  }
}

function FeedRows({ feed }: { feed: readonly AgentActivity[] }) {
  const groups = useMemo(() => groupActivity(feed), [feed]);
  const pending = usePendingApprovals();
  const [showAll, setShowAll] = useState(false);
  const now = useNow(groups);
  if (groups.length === 0) return <EmptyFeed />;
  const settledAt = groups.findIndex((g) => g.kind === "settled");
  const limit = settledAt < 0 || showAll ? groups.length : settledAt + SHOWN_SETTLED;
  const hidden = groups.length - limit;
  return (
    <div className="flex flex-col">
      {pending.count > 0 && <PendingBar pending={pending.items} />}
      <ol className="flex flex-col" aria-label={t("agentFeed.label")}>
        {groups.slice(0, limit).map((g) => (
          <GroupRow key={g.id} group={g} now={now} />
        ))}
      </ol>
      {hidden > 0 && (
        <Button
          size="sm"
          variant="ghost"
          className="m-1.5 self-start text-muted-foreground"
          data-handle="agent:earlier"
          onClick={() => setShowAll(true)}
        >
          {t("activity.earlier", { count: hidden })}
        </Button>
      )}
    </div>
  );
}

function FailedFeed() {
  return (
    <div
      className="flex flex-col items-start gap-2 px-3 py-4"
      data-handle="agent:failed"
      role="alert"
    >
      <p className="flex items-center gap-2 text-13 font-medium text-fg">
        <Icon name="warning" className="text-warning" />
        {t("activity.loadFailedTitle")}
      </p>
      <p className="max-w-120 text-12 text-muted-foreground">{t("activity.loadFailedBody")}</p>
      <Button
        size="sm"
        variant="secondary"
        data-handle="agent:reload"
        onClick={reloadAgentActivity}
      >
        {t("activity.loadFailedRetry")}
      </Button>
    </div>
  );
}

function EmptyFeed() {
  return (
    <div className="flex flex-col items-start gap-1 px-3 py-4" data-handle="agent:empty">
      <p className="flex items-center gap-2 text-13 font-medium text-fg">
        <Icon name="agent" className="text-faint" />
        {t("activity.emptyTitle")}
      </p>
      <p className="max-w-120 text-12 text-muted-foreground">
        {t(source.agents === null ? "activity.emptyOffline" : "activity.emptyHint")}
      </p>
    </div>
  );
}

/** Runs one async action at a time and reports failure in a toast. */
function useBusy() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const run = (fn: () => Promise<void>, failed: PlainMessageId) => {
    setBusy(true);
    fn()
      .catch((err: unknown) => {
        toast(agentFailure(err, t(failed), t("agentFeed.failedHint")));
      })
      .finally(() => setBusy(false));
  };
  return { busy, run };
}

/**
 * "3 changes waiting · Show on canvas · Reject all · Accept all", above the rows. The one place
 * with Show on canvas: rows keep only their own decision.
 */
function PendingBar({ pending }: { pending: readonly AgentActivity[] }) {
  const model = useModelStore();
  const { busy, run } = useBusy();
  const agents = source.agents;
  const blocks = touchedBlocks(pending);
  return (
    <div
      className="flex h-9 items-center gap-2 bg-surface-2 px-3 hairline-b"
      data-handle="agent:pending"
    >
      <span className="size-1.5 shrink-0 rounded-full bg-warning" aria-hidden />
      <span className="flex-1 text-12 font-medium text-fg">
        {t("activity.waiting", { count: pending.length })}
      </span>
      {blocks.length > 0 && (
        <Button
          size="sm"
          variant="ghost"
          data-handle="agent:show-all"
          onClick={() => showOnCanvas(model, blocks)}
        >
          <Icon name="locate" />
          {t("activity.showOnCanvas")}
        </Button>
      )}
      {agents !== null && pending.length > 1 && (
        <>
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            data-handle="agent:reject-all"
            onClick={() =>
              run(() => decideAll(agents, pending, "reject"), "agentFeed.rejectFailed")
            }
          >
            {t("activity.rejectAll")}
          </Button>
          <Button
            size="sm"
            variant="primary"
            disabled={busy}
            data-handle="agent:accept-all"
            onClick={() =>
              run(() => decideAll(agents, pending, "accept"), "agentFeed.acceptFailed")
            }
          >
            {t("activity.acceptAll")}
          </Button>
        </>
      )}
    </div>
  );
}

/**
 * Re-renders when the earliest "working" row stops working, so the indicator goes away on time
 * without a clock ticking every second.
 */
function useNow(groups: readonly ActivityGroup[]): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const until = groups
      .filter((g) => isWorking(g, now))
      .map((g) => (groupItems(g)[0]?.at ?? now) + TRANSACTION_GAP_MS);
    if (until.length === 0) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.max(0, Math.min(...until) - now));
    return () => clearTimeout(timer);
  }, [groups, now]);
  return now;
}

function GroupRow({ group, now }: { group: ActivityGroup; now: number }) {
  return group.kind === "pending" ? (
    <PendingRow group={group} />
  ) : (
    <SettledRow group={group} now={now} />
  );
}

/** An approval: the agent's question, the diff it would apply, Accept and Reject. */
function PendingRow({ group }: { group: Extract<ActivityGroup, { kind: "pending" }> }) {
  const { busy, run } = useBusy();
  const agents = source.agents;
  const { item } = group;
  const id = item.id;
  const scope = unusualScope([item]);
  return (
    <li className="m-1.5" data-handle={`agent:row:${id}`} data-pending>
      <AskCard
        question={askQuestion(group)}
        handle={`agent:ask:${id}`}
        busy={busy}
        meta={
          <>
            <span className="font-mono text-11 text-faint tnum">{item.time}</span>
            {scope !== null && <ScopeChip scope={scope} />}
          </>
        }
        choices={
          agents === null
            ? []
            : [
                {
                  id: "accept",
                  label: t("agentFeed.accept"),
                  icon: <Icon name="check" />,
                  handle: `agent:accept:${id}`,
                  onChoose: () => run(() => agents.accept(id), "agentFeed.acceptFailed"),
                },
                {
                  id: "reject",
                  label: t("agentFeed.reject"),
                  icon: <Icon name="close" />,
                  handle: `agent:reject:${id}`,
                  onChoose: () => run(() => agents.reject(id), "agentFeed.rejectFailed"),
                },
              ]
        }
      >
        {item.diff.length > 0 && <DiffList rows={item.diff} />}
      </AskCard>
    </li>
  );
}

/** One transaction: its calls folded into one line that opens to each step and its outcome. */
function SettledRow({
  group,
  now,
}: {
  group: Extract<ActivityGroup, { kind: "settled" }>;
  now: number;
}) {
  const scope = unusualScope(group.items);
  const { badge, hint } = rowSummary(group);
  const steps: Step[] = stepsOf(group).map((s) => ({
    id: s.item.id,
    label: s.label,
    outcome: s.outcome,
    outcomeLabel: t(STEP_OUTCOME_LABEL[s.item.status]),
    time: s.item.time,
    ...(s.item.diff.length > 0 ? { detail: <DiffList rows={s.item.diff} /> } : {}),
  }));
  const working = isWorking(group, now);
  return (
    <li className="hairline-b" data-handle={`agent:row:${group.id}`}>
      <div className="grid grid-cols-[--spacing(16)_1fr_auto] items-start gap-3 px-3 py-2">
        <span className="pt-0.5 font-mono text-11 text-faint tnum">{group.items[0].time}</span>
        <div className="flex min-w-0 flex-col gap-0.5">
          <div className="flex min-w-0 items-start gap-2">
            <span className="shrink-0 pt-px text-12 font-medium text-fg">{group.agent}</span>
            <StepGroup
              title={rowTitle(group)}
              steps={steps}
              handle={`agent:details:${group.id}`}
              className="flex-1 pt-px"
              {...(working ? { working: t("activity.working", { agent: group.agent }) } : {})}
            />
            {scope !== null && <ScopeChip scope={scope} />}
            {badge !== null && <Badge tone={badge.tone}>{t(badge.label)}</Badge>}
          </div>
          {hint !== null && (
            <p className="text-12 text-pretty text-muted-foreground" data-handle="agent:hint">
              {t(hint)}
            </p>
          )}
        </div>
        <UndoAction group={group} />
      </div>
    </li>
  );
}

function UndoAction({ group }: { group: Extract<ActivityGroup, { kind: "settled" }> }) {
  const { busy, run } = useBusy();
  // A transaction holds at most one edit (activity-summary.ts), so Undo reverts just that one.
  const undo = undoAll(source.agents, group.items);
  if (undo === null) return <div />;
  return (
    <Button
      size="sm"
      variant="ghost"
      disabled={busy}
      data-handle={`agent:undo:${group.id}`}
      onClick={() => run(undo.run, "agentFeed.undoFailed")}
    >
      <Icon name="undo" />
      {t("agentFeed.undo")}
    </Button>
  );
}
