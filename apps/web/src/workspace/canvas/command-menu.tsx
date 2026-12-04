import type { ContextMenuEntry } from "@torvel/ui";
import { Icon } from "@torvel/ui";
import { type CommandSpec, disabledEntry, findCommand } from "../commands.tsx";
import type { CommandId } from "../keymap.ts";

/** One context menu row: a command, a destructive command, or a separator. */
export type CommandMenuItem = CommandId | { readonly id: CommandId; readonly danger: true } | "-";

/**
 * A canvas context menu built from the command registry, so its labels, icons, shortcuts and
 * disabled states are the ones the toolbar, ⌘K and the keymap show. Rows can only name commands
 * that exist (`CommandId`), and a missing command fails loudly in `findCommand`.
 */
export function commandMenu(
  commands: readonly CommandSpec[],
  items: readonly CommandMenuItem[],
): ContextMenuEntry[] {
  return items.map((item): ContextMenuEntry => {
    if (item === "-") return { kind: "separator" };
    const id = typeof item === "string" ? item : item.id;
    const c = findCommand(commands, id);
    return {
      label: c.label,
      icon: <Icon name={c.icon} />,
      ...(c.keys[0] ? { shortcut: c.keys[0] } : {}),
      danger: typeof item !== "string",
      ...disabledEntry(c.enabled),
      onSelect: c.run,
    };
  });
}
