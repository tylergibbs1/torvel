import { Dialog, SegmentedControl, Shortcut } from "@unbuilt/ui";
import { useEffect } from "react";
import { desktopActions } from "../data/desktop.ts";
import { t } from "../locales/t.ts";
import { useUi } from "../state/ui-store.ts";
import { type CommandSpec, useCommands } from "./commands.tsx";
import { runCommand } from "./dispatch.ts";
import { commandForKey, eventToKey, KEYMAPS, type KeymapName } from "./keymap.ts";

function isEditable(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
}

/** One keydown listener that resolves keys through the active keymap to command ids. */
export function useGlobalShortcuts(commands: readonly CommandSpec[]) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const ui = useUi.getState();
      const id = commandForKey(KEYMAPS[ui.keymap], eventToKey(e));
      if (!id) return;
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

/** Native menu picks in the desktop app run the same commands as shortcuts and the toolbar. */
export function useMenuCommands(commands: readonly CommandSpec[]) {
  useEffect(() => {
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
  const setKeymap = useUi((s) => s.setKeymap);
  const commands = useCommands();
  return (
    <Dialog
      open={open}
      onOpenChange={setOpen}
      title={t("shortcuts.title")}
      description={t("shortcuts.description")}
    >
      <div className="flex items-center justify-between px-4 pt-3">
        <span className="text-12 text-muted-foreground">{t("shortcuts.profile")}</span>
        <SegmentedControl<KeymapName>
          aria-label={t("shortcuts.profile")}
          value={keymap}
          onValueChange={setKeymap}
          options={[
            { value: "unbuilt", label: t("shortcuts.profileUnbuilt") },
            { value: "anylogic", label: t("shortcuts.profileAnylogic") },
          ]}
        />
      </div>
      <ul className="grid grid-cols-2 gap-x-6 gap-y-1 p-4">
        {commands
          .filter((c) => c.keys.length > 0)
          .map((c) => (
            <li key={c.id} className="flex h-7 items-center justify-between gap-3 text-13">
              <span className="truncate text-muted-foreground" title={c.label}>
                {c.label}
              </span>
              <Shortcut keys={c.keys[0] ?? ""} />
            </li>
          ))}
      </ul>
    </Dialog>
  );
}
