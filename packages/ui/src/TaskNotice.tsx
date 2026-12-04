import { toast as sonner } from "sonner";
import { Button } from "./Button.tsx";
import { cx } from "./cx.ts";
import { RunStatusGlyph } from "./StatusDot.tsx";

/** How a background job ended: the run-status shapes, so colour never carries it alone. */
export type NoticeOutcome = "finished" | "stopped" | "failed";

export interface TaskNoticeProps {
  readonly outcome: NoticeOutcome;
  /** The outcome in words, for screen readers and the glyph's hover. */
  readonly outcomeLabel: string;
  /** What ended, in a few words: "Experiment finished". */
  readonly title: string;
  /** Said after the title, quieter: "24 runs in 1 min 12 s". */
  readonly note?: string;
  /** The one next step, such as Open results. */
  readonly action?: {
    readonly label: string;
    readonly onSelect: () => void;
    readonly handle?: string;
  };
}

/**
 * News that something ended out of view (an experiment, a long run, an agent's edit): an outcome
 * shape, one line and at most one action. Nothing in it moves.
 */
export function TaskNotice({
  outcome,
  outcomeLabel,
  title,
  note,
  action,
  className,
}: TaskNoticeProps & { className?: string }) {
  return (
    <div
      data-slot="task-notice"
      data-outcome={outcome}
      className={cx("flex min-w-0 items-center gap-2 text-12", className)}
    >
      <RunStatusGlyph status={outcome} label={outcomeLabel} className="self-start mt-1" />
      {/* The note goes under the title, so a narrow toast never cuts the part that matters. */}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-fg" title={title}>
          {title}
        </span>
        {note !== undefined && (
          <span className="truncate text-muted-foreground tnum" title={note}>
            {note}
          </span>
        )}
      </span>
      {action !== undefined && (
        <Button
          size="sm"
          variant="secondary"
          className="shrink-0"
          data-handle={action.handle}
          onClick={action.onSelect}
        >
          {action.label}
        </Button>
      )}
    </div>
  );
}

/**
 * Raises a notice as a toast. Showing one with the same id replaces it, so a job that ends twice
 * says so once. Returns a function that dismisses it.
 */
export function showTaskNotice(notice: TaskNoticeProps & { readonly id: string }): () => void {
  const { id, action, ...rest } = notice;
  sonner(
    <TaskNotice
      {...rest}
      {...(action === undefined
        ? {}
        : {
            action: {
              ...action,
              onSelect: () => {
                sonner.dismiss(id);
                action.onSelect();
              },
            },
          })}
    />,
    { id, duration: 8000 },
  );
  return () => sonner.dismiss(id);
}
