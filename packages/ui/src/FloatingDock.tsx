import { type ComponentProps, forwardRef, type ReactNode } from "react";
import { Button as ShadButton } from "#components/button";
import { Tooltip as ShadTooltip, TooltipContent, TooltipTrigger } from "#components/tooltip";
import { cx } from "./cx.ts";
import {
  dockButtonClass,
  dockClass,
  dockSeparatorClass,
  floatingActive,
  floatingCard,
  floatingPill,
} from "./floating.ts";
import { Shortcut } from "./Kbd.tsx";

/**
 * The bottom-centre canvas dock (Layout, 3D): a dark pill that holds camera, display and layer
 * controls. Always dark-scoped so it reads the same over light and dark scenes.
 */
export function FloatingDock({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div role="toolbar" aria-label={label} data-theme="dark" className={cx(dockClass, className)}>
      {children}
    </div>
  );
}

export interface DockButtonProps extends Omit<ComponentProps<"button">, "children" | "ref"> {
  /** Accessible name and tooltip text. */
  label: string;
  icon: ReactNode;
  /** Keymap notation shown in the tooltip, e.g. "Shift+1". */
  shortcut?: string | undefined;
  /** A toggle that is on, or the active choice of a group. */
  active?: boolean | undefined;
  /** Why the control is unavailable; shown as the tooltip and sets aria-disabled. */
  disabledReason?: string | undefined;
}

/** A 28px round dock button with a zero-delay tooltip above it. */
export const DockButton = forwardRef<HTMLButtonElement, DockButtonProps>(function DockButton(
  { label, icon, shortcut, active, disabledReason, className, onClick, ...rest },
  ref,
) {
  const disabled = disabledReason !== undefined;
  return (
    <ShadTooltip>
      <TooltipTrigger
        delay={0}
        closeDelay={0}
        render={
          <ShadButton
            ref={ref}
            type="button"
            variant="ghost"
            size="icon"
            aria-label={label}
            aria-pressed={active}
            aria-disabled={disabled || undefined}
            className={cx(dockButtonClass, active && floatingActive, className)}
            onClick={disabled ? undefined : onClick}
            {...rest}
          >
            {icon}
          </ShadButton>
        }
      />
      <TooltipContent
        side="top"
        sideOffset={8}
        className="gap-2 rounded-md bg-surface-3 px-2 py-1 text-12 text-foreground shadow-float"
      >
        {disabledReason ?? label}
        {shortcut && !disabled && <Shortcut keys={shortcut} />}
      </TooltipContent>
    </ShadTooltip>
  );
});

export function DockSeparator() {
  return <span aria-hidden className={dockSeparatorClass} />;
}

/** A floating pill for transient status over a canvas (hover name, snapping, run banner). */
export function FloatingPill({ children, className, ...rest }: ComponentProps<"div">) {
  return (
    <div className={cx(floatingPill, className)} {...rest}>
      {children}
    </div>
  );
}

/** A floating card over a canvas (shortcut HUD, legend, popover body). */
export function FloatingCard({ children, className, ...rest }: ComponentProps<"div">) {
  return (
    <div className={cx(floatingCard, className)} {...rest}>
      {children}
    </div>
  );
}
