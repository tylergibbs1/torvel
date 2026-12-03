import type { ReactElement, ReactNode } from "react";
import {
  Tooltip as ShadTooltip,
  TooltipProvider as ShadTooltipProvider,
  TooltipContent,
  TooltipTrigger,
} from "#components/tooltip";
import { Shortcut } from "./Kbd.tsx";

export function TooltipProvider({ children }: { children: ReactNode }) {
  return (
    <ShadTooltipProvider delay={500} closeDelay={0}>
      {children}
    </ShadTooltipProvider>
  );
}

export interface TooltipProps {
  content: ReactNode;
  /** Shortcut shown after the content, e.g. "Mod+K". */
  shortcut?: string;
  side?: "top" | "bottom" | "left" | "right";
  /** The trigger element. It receives the tooltip's props, so it must forward refs. */
  children: ReactElement;
}

/** shadcn Tooltip with content and an optional keymap shortcut. */
export function Tooltip({ content, shortcut, side = "bottom", children }: TooltipProps) {
  return (
    <ShadTooltip>
      <TooltipTrigger render={children} />
      <TooltipContent
        side={side}
        sideOffset={6}
        className="gap-2 rounded-md bg-surface-3 px-2 py-1 text-12 text-foreground shadow-float"
      >
        {content}
        {shortcut && <Shortcut keys={shortcut} />}
      </TooltipContent>
    </ShadTooltip>
  );
}
