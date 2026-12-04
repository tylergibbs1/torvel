import {
  Alert,
  AlertAction,
  AlertDescription,
  AlertTitle,
  Button,
  Icon,
  Popover,
  PopoverTitle,
  useToast,
} from "@torvel/ui";
import { source } from "../../data/source.ts";
import { t } from "../../locales/t.ts";
import { keepMine, takeTheirs, useCollab } from "../../state/collab-store.ts";
import { waitingChanges } from "../../state/follow-state.ts";
import { useModelStore } from "../../state/model-store.ts";
import { DiffList } from "./DiffList.tsx";

/** Non-blocking notice that others changed the shared model while the editor has unsaved edits. */
export function ConflictBar() {
  const conflict = useCollab((s) => waitingChanges(s.follow));
  const busy = useCollab((s) => s.follow.kind === "resolving");
  const store = useModelStore();
  const toast = useToast();
  if (conflict === null) return null;
  const settle = (how: typeof keepMine) =>
    void how(source, store).catch((err: unknown) => {
      console.error(err);
      toast({ title: t("collab.failed"), description: t("collab.failedHint") });
    });
  const actors = [...new Set(conflict.map((c) => c.actor.replace(/^mcp:/, "")))].join(", ");
  const rows = conflict.flatMap((c) => c.diff);
  return (
    <Alert
      role="status"
      className="mx-1.5 mb-1.5 w-auto *:[svg]:text-warning"
      data-handle="collab:conflict"
    >
      <Icon name="merge" />
      <AlertTitle>{t("collab.title", { actors, n: conflict.length })}</AlertTitle>
      <AlertDescription>{t("collab.description")}</AlertDescription>
      <AlertAction className="flex items-center gap-1.5">
        <Popover
          align="end"
          className="flex w-96 flex-col gap-2"
          trigger={
            <Button size="sm" variant="ghost" data-handle="collab:review">
              {t("collab.review")}
            </Button>
          }
        >
          <PopoverTitle className="text-13 font-medium">{t("collab.reviewTitle")}</PopoverTitle>
          {rows.length > 0 ? (
            <DiffList rows={rows} />
          ) : (
            <p className="text-12 text-muted-foreground">{t("collab.noFieldChanges")}</p>
          )}
        </Popover>
        <Button
          size="sm"
          variant="secondary"
          disabled={busy}
          onClick={() => settle(takeTheirs)}
          data-handle="collab:take-theirs"
        >
          {t("collab.takeTheirs")}
        </Button>
        <Button
          size="sm"
          variant="primary"
          disabled={busy}
          onClick={() => settle(keepMine)}
          data-handle="collab:keep-mine"
        >
          {t("collab.keepMine")}
        </Button>
      </AlertAction>
    </Alert>
  );
}
