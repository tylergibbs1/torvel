import { cx } from "./cx.ts";

/**
 * Three dots lighting in turn: the one sign that something is still going (an agent mid-task, a
 * long job). It takes the colour of the text it sits in, never the accent, and holds still when
 * the reader asks for less motion; the label still says it, so put words beside it on screen.
 */
export function Working({ label, className }: { label: string; className?: string }) {
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      data-slot="working"
      className={cx("inline-flex h-2.5 shrink-0 items-center gap-0.5 working-dots", className)}
    >
      <span className="size-1 rounded-full bg-current" />
      <span className="size-1 rounded-full bg-current" />
      <span className="size-1 rounded-full bg-current" />
    </span>
  );
}
