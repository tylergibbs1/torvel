import type { ReactNode } from "react";
import { Badge as ShadBadge } from "#components/badge";
import { cx } from "./cx.ts";

/**
 * Text-role tones only. Block states are not badge tones: a state is shown with StatusDot,
 * whose shape carries the meaning that colour alone cannot.
 */
export type BadgeTone = "neutral" | "accent" | "success" | "warning" | "danger";

const tones: Record<BadgeTone, string> = {
  neutral: "bg-surface-3 text-muted-foreground",
  accent: "bg-brand-soft text-brand-text",
  success: "bg-success/12 text-success",
  warning: "bg-warning/14 text-warning",
  danger: "bg-danger-soft text-danger",
};

/** shadcn Badge with Unbuilt's tones. */
export function Badge({
  tone = "neutral",
  children,
  className,
}: {
  tone?: BadgeTone;
  children: ReactNode;
  className?: string;
}) {
  return (
    <ShadBadge className={cx("h-4.5 gap-1 rounded-sm px-1.5 text-11 tnum", tones[tone], className)}>
      {children}
    </ShadBadge>
  );
}
