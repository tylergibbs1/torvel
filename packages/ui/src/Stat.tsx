import type { ReactNode } from "react";
import { cx } from "./cx.ts";

/** One KPI: a field label, a large tabular number and a small muted unit. */
export function Stat({
  label,
  value,
  unit,
  detail,
  size = "lg",
  className,
}: {
  label: ReactNode;
  value: string;
  unit?: string;
  detail?: ReactNode;
  size?: "md" | "lg";
  className?: string;
}) {
  return (
    <div className={cx("flex min-w-0 flex-col gap-1", className)}>
      {/* A KPI name is read once and must stay whole: it wraps rather than truncates. */}
      <div className="text-balance text-12 text-muted-foreground">{label}</div>
      <div className="flex items-baseline gap-1">
        {/* Tracking comes from the type token (text-20 / text-32 carry their own letter-spacing). */}
        <span className={cx("font-light tnum text-fg", size === "lg" ? "text-32" : "text-20")}>
          {value}
        </span>
        {unit && <span className="text-12 text-faint">{unit}</span>}
      </div>
      {/* Prose, not a number column: tabular figures would widen its hyphens and spaces. */}
      {detail && <div className="text-pretty text-11 text-faint">{detail}</div>}
    </div>
  );
}
