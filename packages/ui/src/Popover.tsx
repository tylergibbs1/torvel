import type { ReactElement, ReactNode } from "react";
import {
  PopoverContent,
  PopoverDescription,
  PopoverTitle,
  PopoverTrigger,
  Popover as ShadPopover,
} from "#components/popover";
import { cn } from "#lib/utils";
import { Tooltip } from "./Tooltip.tsx";

export interface PopoverProps {
  trigger: ReactElement;
  children: ReactNode;
  side?: "top" | "bottom" | "left" | "right";
  align?: "start" | "center" | "end";
  className?: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Names an icon-only trigger on hover and focus. */
  tooltip?: ReactNode;
}

/** shadcn Popover with the trigger passed as an element. */
export function Popover({
  trigger,
  children,
  side = "bottom",
  align = "center",
  className,
  open,
  onOpenChange,
  tooltip,
}: PopoverProps) {
  const opener = <PopoverTrigger render={trigger} />;
  return (
    <ShadPopover
      {...(open !== undefined ? { open } : {})}
      {...(onOpenChange ? { onOpenChange: (o: boolean) => onOpenChange(o) } : {})}
    >
      {tooltip ? <Tooltip content={tooltip}>{opener}</Tooltip> : opener}
      <PopoverContent
        side={side}
        align={align}
        sideOffset={6}
        className={cn("w-auto rounded-lg p-3 text-13", className)}
      >
        {children}
      </PopoverContent>
    </ShadPopover>
  );
}

export { PopoverDescription, PopoverTitle };
