import { Button, Shortcut } from "@torvel/ui";
import { useEffect } from "react";
import { desktopActions, desktopMenu } from "../data/desktop.ts";
import { type PlainMessageId, t } from "../locales/t.ts";
import { useUi } from "../state/ui-store.ts";
import { type CommandSpec, useCommands } from "./commands.tsx";
import { runCommand } from "./dispatch.ts";
import { FittedDialog } from "./FittedDialog.tsx";
import { controlOwnsKey, scopesAt } from "./key-scope.ts";
import { commandForKey, eventToKey, KEYMAPS, type KeymapName, keyScopeOf } from "./keymap.ts";
import { menuStateSender } from "./native-menu.ts";

function isEditable(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
}

/**
 * One keydown listener that resolves keys through the active keymap to command ids, in the focus
 * scopes of the event target (key-scope.ts): timeline keys only work with focus in the timeline.
 */
export function useGlobalShortcuts(commands: readonly CommandSpec[]) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const ui = useUi.getState();
      const key = eventToKey(e);
      const id = commandForKey(KEYMAPS[ui.keymap], key, scopesAt(e.target));
      if (!id) return;
      if (keyScopeOf(id) !== "workspace" && controlOwnsKey(e.target, key)) return;
      const command = commands.find((c) => c.id === id);
      if (!command) return;
      if (!command.global && (isEditable(e.target) || ui.commandOpen)) return;
      e.preventDefault();
      runCommand(commands, id);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [commands]);
}

const menu = desktopMenu();
const menuSender = menu === null ? null : menuStateSender((items) => menu.setMenuState(items));

/**
 * Native menu picks in the desktop app run the same commands as shortcuts and the toolbar,
 * and the menu greys out and ticks items as the commands' own state says.
 */
export function useMenuCommands(commands: readonly CommandSpec[]) {
  useEffect(() => {
    menuSender?.update(commands);
    const desktop = desktopActions();
    if (desktop === null) return;
    return desktop.onCommand((id) => {
      runCommand(commands, id);
    });
  }, [commands]);
}

export function ShortcutsDialog() {
  const open = useUi((s) => s.shortcutsOpen);
  const setOpen = useUi((s) => s.setShortcutsOpen);
  const keymap = useUi((s) => s.keymap);
  const commands = useCommands();
  return (
    <FittedDialog
      open={open}
      onOpenChange={setOpen}
      title={t("shortcuts.title")}
      description={t("shortcuts.description", { profile: t(KEYMAP_LABEL[keymap]) })}
      className="sm:max-w-160"
      footer={
        <Button
          variant="ghost"
          size="md"
          className="me-auto"
          onClick={() => {
            setOpen(false);
            useUi.getState().setSettingsOpen(true);
          }}
        >
          {t("cmd.view.settings")}
        </Button>
      }
    >
      <ul className="grid grid-cols-2 gap-x-6 gap-y-1 p-4">
        {commands
          .filter((c) => c.keys.length > 0)
          .map((c) => (
            <li key={c.id} className="flex h-7 items-center justify-between gap-3 text-13">
              <span className="truncate text-muted-foreground" title={c.label}>
                {c.label}
              </span>
              <Shortcut keys={c.keys[0] ?? ""} className="shrink-0" />
            </li>
          ))}
      </ul>
    </FittedDialog>
  );
}

export const KEYMAP_LABEL = {
  torvel: "shortcuts.profileTorvel",
  eclipse: "shortcuts.profileEclipse",
} as const satisfies Record<KeymapName, PlainMessageId>;
