import type { ReactNode } from "react";
import { cx } from "./cx.ts";

/**
 * A titled region with a hairline under its header. Title is the region's accessible name. The
 * card it sits in (surface, radius, elevation) belongs to the layout, not to the panel.
 */
export function Panel({
  title,
  actions,
  children,
  className,
  bodyClassName,
}: {
  title: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section className={cx("flex min-h-0 flex-col", className)}>
      <PanelHeader actions={actions}>{title}</PanelHeader>
      <div className={cx("min-h-0 flex-1", bodyClassName)}>{children}</div>
    </section>
  );
}

/**
 * The 36 px header row. `children` is the title; `heading` replaces the title element when the
 * header carries more than a name (an editable name and its kind).
 */
export function PanelHeader({
  children,
  actions,
  heading,
}: {
  children?: ReactNode;
  actions?: ReactNode;
  heading?: ReactNode;
}) {
  return (
    <header className="flex h-9 shrink-0 items-center gap-2 pr-1.5 pl-3 hairline-b">
      {heading ?? (
        <h2 className="min-w-0 flex-1 truncate text-13 font-semibold text-fg">{children}</h2>
      )}
      {actions && <div className="flex items-center gap-0.5">{actions}</div>}
    </header>
  );
}
