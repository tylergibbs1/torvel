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
}

/** shadcn Dialog, controlled, with Unbuilt's panel surface. */
export function Dialog({
  open,
  onOpenChange,
  title,
  hideTitle = false,
  description,
  children,
  className,
  placement = "center",
}: DialogProps) {
  return (
    <ShadDialog open={open} onOpenChange={(o) => onOpenChange(o)}>
      <DialogContent
        showCloseButton={false}
        className={cn(
          "block gap-0 rounded-xl bg-popover p-0 text-13 squircle sm:max-w-140",
          placement === "top" ? "top-[12vh] translate-y-0 shadow-popover" : "shadow-elevation-6",
          className,
        )}
      >
        <DialogTitle className={hideTitle ? "sr-only" : "px-4 pt-4 text-15 font-semibold"}>
          {title}
        </DialogTitle>
        {description && (
          <DialogDescription className="px-4 pt-1 text-13">{description}</DialogDescription>
        )}
        {children}
      </DialogContent>
    </ShadDialog>
  );
}

export { DialogClose };
