import type { ReactNode } from "react";
import { Button } from "./Button.tsx";
import { cx } from "./cx.ts";

/** One answer to a question an agent put to the user. The first choice is the primary one. */
export interface AskChoice {
  readonly id: string;
  readonly label: string;
  readonly icon?: ReactNode;
  /** Defaults to `<card handle>:<id>`. */
  readonly handle?: string;
  readonly onChoose: () => void;
}

/**
 * A decision an agent has put to the user: the question, what it would change, and its choices
 * as buttons in tab order. While it waits it wears the dashed frame of every pending change;
 * once decided, pass no choices and it stays as a record of what was asked. Composed from kit
 * Button; the frame is the pending outline, not a card.
 */
export function AskCard({
  question,
  meta,
  choices,
  busy = false,
  children,
  handle,
  className,
}: {
  question: string;
  /** Quiet facts after the question: a time, a scope chip. */
  meta?: ReactNode;
  /** At most three; none once the question is settled. */
  choices:
    | readonly []
    | readonly [AskChoice]
    | readonly [AskChoice, AskChoice]
    | readonly [AskChoice, AskChoice, AskChoice];
  /** A choice is being carried out: the buttons stay put but take no second press. */
  busy?: boolean;
  /** What the decision would change, such as a diff. */
  children?: ReactNode;
  handle: string;
  className?: string;
}) {
  const waiting = choices.length > 0;
  return (
    <section
      aria-label={question}
      data-slot="ask-card"
      data-handle={handle}
      data-pending={waiting || undefined}
      className={cx(
        "flex min-w-0 flex-col gap-2 rounded-control px-3 py-2",
        waiting && "outline-1 outline-line-strong outline-dashed -outline-offset-1",
        className,
      )}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <p className="min-w-0 text-12 font-medium text-pretty text-fg">{question}</p>
        {meta}
      </div>
      {children}
      {waiting && (
        <div className="flex flex-wrap items-center gap-1.5">
          {choices.map((c, i) => (
            <Button
              key={c.id}
              size="sm"
              variant={i === 0 ? "primary" : i === 1 ? "secondary" : "ghost"}
              disabled={busy}
              data-handle={c.handle ?? `${handle}:${c.id}`}
              onClick={c.onChoose}
            >
              {c.icon}
              {c.label}
            </Button>
          ))}
        </div>
      )}
    </section>
  );
}
