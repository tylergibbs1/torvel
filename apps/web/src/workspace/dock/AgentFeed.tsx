import { Badge, type BadgeTone, Button, useToast } from "@unbuilt/ui";
import { Check, Undo2, X } from "lucide-react";
import { useState } from "react";
import { source } from "../../data/source.ts";
import type { AgentActivity, McpScope } from "../../data/types.ts";
import { t } from "../../locales/t.ts";
import { useAgentActivity } from "../../state/agent-store.ts";
import { actionFor } from "../agent/agent-actions.ts";
import { DiffList } from "../agent/DiffList.tsx";

const SCOPE_TONE: Record<McpScope, BadgeTone> = {
  read: "neutral",
  write: "accent",
  run: "warning",
  export: "neutral",
};
const STATUS_TONE: Record<AgentActivity["status"], BadgeTone> = {
  applied: "success",
  proposed: "warning",
  denied: "danger",
  reverted: "neutral",
};

export function AgentFeed() {
  const items = useAgentActivity();
  return (
    <ol className="flex flex-col" aria-label={t("agentFeed.label")}>
      {items.map((a) => (
        <li
          key={a.id}
          className="grid grid-cols-[--spacing(16)_1fr_auto] gap-3 px-3 py-2 hairline-b"
        >
          <span className="pt-px font-mono text-11 text-faint tnum">{a.time}</span>
          <div className="flex min-w-0 flex-col gap-1">
            <div className="flex items-center gap-2">
              <span className="font-mono text-12 text-fg">{a.command}</span>
              <Badge tone={SCOPE_TONE[a.scope]}>{a.scope}</Badge>
              <Badge tone={STATUS_TONE[a.status]}>{t(`agentFeed.status.${a.status}`)}</Badge>
              <span className="text-11 text-faint">{a.agent}</span>
            </div>
            <p className="text-12 text-muted-foreground">{a.summary}</p>
            {a.diff.length > 0 && (
              <div className="mt-0.5">
                <DiffList rows={a.diff} />
              </div>
            )}
          </div>
          <ActivityButtons activity={a} />
        </li>
      ))}
    </ol>
  );
}

function ActivityButtons({ activity }: { activity: AgentActivity }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const action = actionFor(source.agents, activity);
  const run = (fn: () => Promise<void>, failed: string) => {
    setBusy(true);
    fn()
      .catch((err: unknown) => {
        console.error(err);
        toast({ title: failed, description: t("agentFeed.failedHint") });
      })
      .finally(() => setBusy(false));
  };
  switch (action.kind) {
    case "none":
      return <div />;
    case "decide":
      return (
        <div className="flex items-start gap-1">
          <Button
            size="sm"
            variant="primary"
            disabled={busy}
            data-handle={`agent:accept:${activity.id}`}
            onClick={() => run(action.accept, t("agentFeed.acceptFailed"))}
          >
            <Check />
            {t("agentFeed.accept")}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            data-handle={`agent:reject:${activity.id}`}
            onClick={() => run(action.reject, t("agentFeed.rejectFailed"))}
          >
            <X />
            {t("agentFeed.reject")}
          </Button>
        </div>
      );
    case "undo":
      return (
        <div>
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            data-handle={`agent:undo:${activity.id}`}
            onClick={() => run(action.undo, t("agentFeed.undoFailed"))}
          >
            <Undo2 />
            {t("agentFeed.undo")}
          </Button>
        </div>
      );
  }
}
