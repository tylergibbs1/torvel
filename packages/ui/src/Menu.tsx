import type { ReactElement, ReactNode } from "react";
import {
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
  ContextMenu as ShadContextMenu,
} from "#components/context-menu";
import {
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  DropdownMenu as ShadDropdownMenu,
} from "#components/dropdown-menu";
import { Shortcut } from "./Kbd.tsx";

export type MenuEntry =
  | {
      kind?: "item";
      label: string;
      icon?: ReactNode;
      shortcut?: string;
      onSelect: () => void;
      danger?: boolean;
      disabled?: boolean;
    }
  | { kind: "separator" };

const ITEM = "h-7 text-13 [&_svg:not([class*='size-'])]:size-3.5";

function itemBody(entry: Extract<MenuEntry, { label: string }>) {
  return (
    <>
      {entry.icon}
      <span className="flex-1 truncate" title={entry.label}>
        {entry.label}
      </span>
      {entry.shortcut && <Shortcut keys={entry.shortcut} className="ml-4" />}
    </>
  );
}

/** shadcn DropdownMenu driven by a plain entry list. */
export function Menu({
  trigger,
  entries,
  align = "start",
  className,
}: {
  trigger: ReactElement;
  entries: readonly MenuEntry[];
  align?: "start" | "center" | "end";
  className?: string;
}) {
  return (
    <ShadDropdownMenu>
      <DropdownMenuTrigger render={trigger} />
      <DropdownMenuContent align={align} className={className ?? "min-w-48"}>
        {entries.map((entry, i) =>
          entry.kind === "separator" ? (
            // biome-ignore lint/suspicious/noArrayIndexKey: separators have no identity
            <DropdownMenuSeparator key={`sep-${i}`} />
          ) : (
            <DropdownMenuItem
              key={entry.label}
              className={ITEM}
              disabled={entry.disabled ?? false}
              variant={entry.danger ? "destructive" : "default"}
              onClick={entry.onSelect}
            >
              {itemBody(entry)}
            </DropdownMenuItem>
          ),
        )}
      </DropdownMenuContent>
    </ShadDropdownMenu>
  );
}

/** shadcn ContextMenu around `children`, driven by a plain entry list. */
export function ContextMenu({
  children,
  entries,
  className,
}: {
  children: ReactNode;
  entries: readonly MenuEntry[];
  className?: string;
}) {
  return (
    <ShadContextMenu>
      <ContextMenuTrigger className={className}>{children}</ContextMenuTrigger>
      <ContextMenuContent className="min-w-52">
        {entries.map((entry, i) =>
          entry.kind === "separator" ? (
            // biome-ignore lint/suspicious/noArrayIndexKey: separators have no identity
            <ContextMenuSeparator key={`sep-${i}`} />
          ) : (
            <ContextMenuItem
              key={entry.label}
              className={ITEM}
              disabled={entry.disabled ?? false}
              variant={entry.danger ? "destructive" : "default"}
              onClick={entry.onSelect}
            >
              {itemBody(entry)}
            </ContextMenuItem>
          ),
        )}
      </ContextMenuContent>
    </ShadContextMenu>
  );
}
