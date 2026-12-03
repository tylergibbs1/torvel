import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "#components/collapsible";
import { Label } from "#components/label";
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

export function PanelHeader({ children, actions }: { children: ReactNode; actions?: ReactNode }) {
  return (
    <header className="flex h-9 shrink-0 items-center gap-2 pr-1.5 pl-3 hairline-b">
      <h2 className="min-w-0 flex-1 truncate text-13 font-semibold text-fg">{children}</h2>
      {actions && <div className="flex items-center gap-0.5">{actions}</div>}
    </header>
  );
}

/** Collapsible form section (shadcn Collapsible) used inside inspectors. */
export function Section({
  title,
  children,
  aside,
  defaultOpen = true,
}: {
  title: string;
  children: ReactNode;
  aside?: ReactNode;
  defaultOpen?: boolean;
}) {
  return (
    <Collapsible defaultOpen={defaultOpen} className="group/section hairline-b">
      <div className="flex h-8 items-center gap-1.5 pr-3 transition-colors duration-150 hover:bg-hover">
        <CollapsibleTrigger className="flex h-full flex-1 cursor-default items-center gap-1.5 pl-3 text-left text-13 font-medium text-fg outline-none select-none focus-visible:bg-hover">
          <ChevronRight
            aria-hidden
            className="size-3 text-faint transition-transform duration-150 ease-out group-data-open/section:rotate-90"
          />
          <span className="flex-1">{title}</span>
        </CollapsibleTrigger>
        {aside}
      </div>
      <CollapsibleContent className="flex flex-col gap-1.5 px-3 pt-0.5 pb-3">
        {children}
      </CollapsibleContent>
    </Collapsible>
  );
}

/** Label-left form row (shadcn Label): fixed label column, control fills the rest. */
export function Field({
  label,
  htmlFor,
  children,
  hint,
}: {
  label: ReactNode;
  htmlFor?: string;
  children: ReactNode;
  hint?: ReactNode;
}) {
  return (
    <div className="grid grid-cols-[--spacing(28)_1fr] items-start gap-x-2">
      <Label
        {...(htmlFor ? { htmlFor } : {})}
        className="flex h-7 items-center truncate text-12 font-normal text-muted-foreground"
      >
        {label}
      </Label>
      <div className="flex min-w-0 flex-col gap-1">
        {children}
        {hint && <div className="text-11 text-faint">{hint}</div>}
      </div>
    </div>
  );
}
