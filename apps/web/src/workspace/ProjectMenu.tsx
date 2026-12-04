import { Icon, Menu, type MenuEntry } from "@torvel/ui";
import type { ReactElement } from "react";
import { t } from "../locales/t.ts";
import { useModel, useModelStore } from "../state/model-store.ts";
import { type CommandSpec, disabledEntry, findCommand } from "./commands.tsx";
import type { CommandId } from "./keymap.ts";
import { openFolder, useRecentProjects } from "./project-actions.ts";

const NEW: readonly CommandId[] = [
  "project.new",
  "project.sample.productionLine",
  "project.sample.warehouse",
  "project.sample.shiftChange",
  "project.sample.siteEntrance",
  "project.open",
  "project.openReadOnly",
];
const SAVE: readonly CommandId[] = ["project.save", "project.saveAs"];

/**
 * The project switcher behind the project name in the header: open for editing (when read-only),
 * new (blank or from a sample), open, open read-only, the recent projects (a missing folder listed with its reason), save and save as. Every
 * switch goes through the unsaved-changes guard.
 */
export function ProjectMenu({
  commands,
  trigger,
}: {
  commands: readonly CommandSpec[];
  trigger: ReactElement;
}) {
  const store = useModelStore();
  const recent = useRecentProjects();
  // Read-only, the way back to editing leads the menu; editing, it would only ever be disabled.
  const viewing = useModel((s) => s.access.kind === "view");
  const entry = (id: CommandId): MenuEntry => {
    const c = findCommand(commands, id);
    return {
      label: c.label,
      icon: <Icon name={c.icon} />,
      ...(c.keys[0] ? { shortcut: c.keys[0] } : {}),
      ...disabledEntry(c.enabled),
      onSelect: c.run,
    };
  };
  const recentEntries: MenuEntry[] = recent.map((p) => ({
    label: p.name,
    icon: <Icon name="folder-open" />,
    ...(p.exists ? {} : { disabled: { reason: `${t("projects.missing")}: ${p.path}` } }),
    onSelect: () => void openFolder(store, p.path),
  }));
  const entries: MenuEntry[] = [
    ...(viewing ? [entry("project.openForEditing"), { kind: "separator" } as const] : []),
    ...NEW.map(entry),
    ...(recentEntries.length > 0 ? [{ kind: "separator" } as const, ...recentEntries] : []),
    { kind: "separator" },
    ...SAVE.map(entry),
  ];
  return <Menu trigger={trigger} entries={entries} className="w-max min-w-64 max-w-96" />;
}
