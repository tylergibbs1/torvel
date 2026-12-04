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
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  DropdownMenu as ShadDropdownMenu,
} from "#components/dropdown-menu";
import { Shortcut } from "./Kbd.tsx";

/** Why an entry cannot run. An entry is disabled only with a reason, which the menu shows. */
export interface DisabledReason {
  readonly reason: string;
}

export type MenuEntry =
  | {
      kind?: "item";
      label: string;
      icon?: ReactNode;
      shortcut?: string;
      onSelect: () => void;
      danger?: boolean;
      disabled?: DisabledReason;
    }
  /** One value of a pick-one list (consecutive radio entries form one group). */
  | { kind: "radio"; label: string; checked: boolean; onSelect: () => void }
  | { kind: "separator" };

type ItemEntry = Extract<MenuEntry, { kind?: "item" }>;
type RadioEntry = Extract<MenuEntry, { kind: "radio" }>;
/** Context menus run commands; they hold no pick-one lists. */
export type ContextMenuEntry = Exclude<MenuEntry, RadioEntry>;

/** A disabled row keeps full opacity so its reason stays readable; only the label and icon dim. */
const ITEM =
  "min-h-7 text-13 data-disabled:opacity-100 [&_svg:not([class*='size-'])]:size-3.5 data-disabled:[&>svg]:opacity-50";

function itemBody(entry: ItemEntry) {
  return (
    <>
      {entry.icon}
      <span className="flex min-w-0 flex-1 flex-col py-1">
        <span className={entry.disabled ? "truncate opacity-50" : "truncate"} title={entry.label}>
          {entry.label}
        </span>
        {entry.disabled && (
          <span className="text-11 text-faint" data-slot="menu-disabled-reason">
            {entry.disabled.reason}
          </span>
        )}
      </span>
      {entry.shortcut && (
        <Shortcut
          keys={entry.shortcut}
          className={entry.disabled ? "ml-4 self-start pt-1 opacity-50" : "ml-4"}
        />
      )}
    </>
  );
}

/** Splits entries into runs, so consecutive radio entries render as one radio group. */
type Run =
  | { kind: "radios"; entries: RadioEntry[]; at: number }
  | { kind: "one"; entry: ContextMenuEntry; at: number };
function runs(entries: readonly MenuEntry[]): Run[] {
  const out: Run[] = [];
  entries.forEach((entry, at) => {
    const last = out[out.length - 1];
    if (entry.kind === "radio") {
      if (last?.kind === "radios") last.entries.push(entry);
      else out.push({ kind: "radios", entries: [entry], at });
    } else out.push({ kind: "one", entry, at });
  });
  return out;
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
      <DropdownMenuContent align={align} className={className ?? "w-max min-w-48 max-w-96"}>
        {runs(entries).map((run) => {
          if (run.kind === "radios") {
            const checked = run.entries.find((e) => e.checked)?.label ?? "";
            return (
              <DropdownMenuRadioGroup key={`radios-${run.at}`} value={checked}>
                {run.entries.map((e) => (
                  <DropdownMenuRadioItem
                    key={e.label}
                    value={e.label}
                    className={ITEM}
                    onClick={e.onSelect}
                  >
                    <span className="flex-1 truncate">{e.label}</span>
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            );
          }
          const entry = run.entry;
          return entry.kind === "separator" ? (
            <DropdownMenuSeparator key={`sep-${run.at}`} />
          ) : (
            <DropdownMenuItem
              key={entry.label}
              className={ITEM}
              disabled={entry.disabled !== undefined}
              variant={entry.danger ? "destructive" : "default"}
              onClick={entry.onSelect}
            >
              {itemBody(entry)}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </ShadDropdownMenu>
  );
}

/** shadcn ContextMenu around `children`, driven by a plain entry list (no radio entries). */
export function ContextMenu({
  children,
  entries,
  className,
}: {
  children: ReactNode;
  entries: readonly ContextMenuEntry[];
  className?: string;
}) {
  return (
    <ShadContextMenu>
      <ContextMenuTrigger className={className}>{children}</ContextMenuTrigger>
      <ContextMenuContent className="w-max min-w-52 max-w-96">
        {entries.map((entry, i) =>
          entry.kind === "separator" ? (
            // biome-ignore lint/suspicious/noArrayIndexKey: separators have no identity
            <ContextMenuSeparator key={`sep-${i}`} />
          ) : (
            <ContextMenuItem
              key={entry.label}
              className={ITEM}
              disabled={entry.disabled !== undefined}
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
