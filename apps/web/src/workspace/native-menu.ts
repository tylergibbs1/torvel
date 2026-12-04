import type { MenuItemState } from "../data/desktop.ts";
import type { CommandSpec } from "./commands.tsx";

/**
 * What the desktop menu shows for each command: the registry's label (so "Pause run" while
 * running), the active keymap profile's keys, greyed out when disabled, ticked when on.
 */
export function menuState(commands: readonly CommandSpec[]): MenuItemState[] {
  return commands.map((c) => ({
    id: c.id,
    label: c.label,
    keys: c.keys,
    enabled: c.enabled.ok,
    checked: c.checked === true,
  }));
}

/**
 * Sends menu state to the shell only when it changed, and at most once per `delayMs`, so a
 * burst of store updates (dragging, a running model) rebuilds the native menu once.
 */
export function menuStateSender(
  send: (items: readonly MenuItemState[]) => void,
  delayMs = 100,
): { update(commands: readonly CommandSpec[]): void; dispose(): void } {
  let last = "";
  let pending: MenuItemState[] | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const flush = () => {
    timer = undefined;
    if (pending === null) return;
    const json = JSON.stringify(pending);
    if (json !== last) {
      last = json;
      send(pending);
    }
    pending = null;
  };
  return {
    update(commands) {
      pending = menuState(commands);
      timer ??= setTimeout(flush, delayMs);
    },
    dispose() {
      clearTimeout(timer);
      timer = undefined;
    },
  };
}
