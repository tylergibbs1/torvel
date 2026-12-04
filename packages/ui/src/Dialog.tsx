import type { ReactNode } from "react";
import {
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Dialog as ShadDialog,
} from "#components/dialog";
import { cn } from "#lib/utils";

export interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Accessible title. Hidden visually when `hideTitle` is set (e.g. a command palette). */
  title: string;
  hideTitle?: boolean;
  description?: ReactNode;
  children: ReactNode;
  className?: string;
  /** Vertical placement: centred dialog, or near the top like a command palette. */
  placement?: "center" | "top";
  /**
   * Actions pinned below the body (a close or confirm button). With a footer the body scrolls
   * between a fixed header and footer; without one the children manage their own scrolling (⌘K).
   */
  footer?: ReactNode;
}

/**
 * shadcn Dialog, controlled, on the panel surface. It never leaves the window: capped at the
 * viewport less a 16 px margin, with the title and footer fixed and only the body scrolling.
 */
export function Dialog({
  open,
  onOpenChange,
  title,
  hideTitle = false,
  description,
  children,
  className,
  placement = "center",
  footer,
}: DialogProps) {
  return (
    <ShadDialog open={open} onOpenChange={(o) => onOpenChange(o)}>
      <DialogContent
        showCloseButton={false}
        className={cn(
          "flex max-h-[calc(100dvh-2rem)] flex-col gap-0 rounded-panel p-0 text-13 squircle sm:max-w-140",
          placement === "top"
            ? "top-[12vh] max-h-[calc(88dvh-1rem)] translate-y-0 bg-popover shadow-popover"
            : "bg-surface-1 shadow-elevation-6",
          className,
        )}
      >
        <DialogTitle className={hideTitle ? "sr-only" : "shrink-0 px-4 pt-4 text-15 font-semibold"}>
          {title}
        </DialogTitle>
        {description && (
          <DialogDescription className="shrink-0 px-4 pt-1 text-13">
            {description}
          </DialogDescription>
        )}
        {footer === undefined ? (
          children
        ) : (
          <>
            <div className="min-h-0 flex-1 overflow-y-auto" data-slot="dialog-body">
              {children}
            </div>
            <div
              className="flex shrink-0 justify-end gap-2 px-4 py-3 hairline-t"
              data-slot="dialog-footer"
            >
              {footer}
            </div>
          </>
        )}
      </DialogContent>
    </ShadDialog>
  );
}

export { DialogClose };
