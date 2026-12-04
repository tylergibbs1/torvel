import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "#components/collapsible";
import { cx } from "./cx.ts";
import { Pressable } from "./Pressable.tsx";
import { RunStatusGlyph } from "./StatusDot.tsx";
import { Working } from "./Working.tsx";

/** How one step ended, as a run-status shape; `working` while it has not. */
export type StepOutcome = "working" | "finished" | "stopped" | "failed";

/** One call an agent made, said as what it did ("Changed 1 block"), not as a tool and its arguments. */
export interface Step {
  readonly id: string;
  readonly label: string;
  readonly outcome: StepOutcome;
  /** The outcome in words, for screen readers and the glyph's hover. */
  readonly outcomeLabel: string;
  /** Shown before the label, quieter: the clock time it ran. */
  readonly time?: string;
  /** Opened under the step: what it changed. */
  readonly detail?: ReactNode;
}

function Outcome({ step }: { step: Step }) {
  return step.outcome === "working" ? (
    <Working label={step.outcomeLabel} className="text-muted-foreground" />
  ) : (
    <RunStatusGlyph status={step.outcome} label={step.outcomeLabel} />
  );
}

/**
 * A run of calls folded into one line that opens to each call with its outcome. A long run says
 * little more than its first line does, so it stays one line until asked. A lone step opens to
 * its detail alone: the line already says what it did. Built on shadcn Collapsible.
 */
export function StepGroup({
  title,
  steps,
  working,
  defaultOpen = false,
  handle,
  className,
}: {
  /** The folded line, "Changed 3 blocks · 4 steps". */
  title: string;
  steps: readonly Step[];
  /** Set while the group is still going: the indicator's label. */
  working?: string;
  defaultOpen?: boolean;
  handle?: string;
  className?: string;
}) {
  const [only] = steps;
  const lone = steps.length === 1 && only !== undefined;
  const opens = !lone || only.detail !== undefined;
  return (
    <Collapsible
      defaultOpen={defaultOpen}
      className={cx("group/steps flex min-w-0 flex-col gap-1", className)}
      data-slot="step-group"
    >
      <CollapsibleTrigger
        disabled={!opens}
        render={
          <Pressable
            variant="bare"
            className="min-w-0 justify-start gap-1.5 self-start text-12 text-muted-foreground hover:text-fg disabled:opacity-100"
            data-handle={handle}
          >
            <span className="min-w-0 truncate" title={title}>
              {title}
            </span>
            {working !== undefined && <Working label={working} />}
            {opens && (
              <ChevronRight
                aria-hidden
                className="size-3.5 shrink-0 text-faint transition-transform duration-150 ease-out group-data-open/steps:rotate-90"
              />
            )}
          </Pressable>
        }
      />
      <CollapsibleContent>
        {lone ? (
          only.detail
        ) : (
          <ol className="flex flex-col gap-1.5 border-l border-line ps-2.5">
            {steps.map((s) => (
              <li key={s.id} className="flex min-w-0 flex-col gap-1" data-step={s.id}>
                <span className="flex min-w-0 items-center gap-2 text-12">
                  <Outcome step={s} />
                  {s.time !== undefined && (
                    <span className="shrink-0 font-mono text-11 text-faint tnum">{s.time}</span>
                  )}
                  <span className="min-w-0 truncate text-muted-foreground" title={s.label}>
                    {s.label}
                  </span>
                </span>
                {s.detail !== undefined && <div className="ps-4">{s.detail}</div>}
              </li>
            ))}
          </ol>
        )}
      </CollapsibleContent>
    </Collapsible>
  );
}
