// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { checkTransitions } from "@torvel/fixtures";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type Modal,
  type ModalEvent,
  type ModalKind,
  nextModal,
} from "../src/state/modal-state.ts";
import { useUi } from "../src/state/ui-store.ts";
import type { CommandSpec } from "../src/workspace/commands.tsx";
import { useGlobalShortcuts } from "../src/workspace/shortcuts.tsx";

afterEach(() => {
  cleanup();
  useUi.getState().closeModal();
});

/** Mounts the shortcut listener alone, with only `edit.delete`. */
function Host({ commands }: { commands: readonly CommandSpec[] }) {
  useGlobalShortcuts(commands);
  return null;
}

function mount() {
  const run = vi.fn();
  const del: CommandSpec = {
    id: "edit.delete",
    label: "Delete",
    icon: "trash",
    scope: "edit",
    keys: ["Delete"],
    enabled: { ok: true },
    run,
  };
  render(<Host commands={[del]} />);
  const press = () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete" }));
  return { run, press };
}

describe("global shortcuts", () => {
  it("run a canvas command when no dialog is open", () => {
    const { run, press } = mount();
    press();
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("do not reach the canvas behind any open dialog", () => {
    // Regression: only the command palette blocked keys, so Delete inside Settings deleted the
    // selected blocks behind it.
    const { run, press } = mount();
    for (const open of [
      () => useUi.getState().setSettingsOpen(true),
      () => useUi.getState().setShortcutsOpen(true),
      () => useUi.getState().setAgentOpen(true),
      () => useUi.getState().setCommandOpen(true),
    ]) {
      open();
      press();
      useUi.getState().closeModal();
    }
    expect(run).not.toHaveBeenCalled();
  });
});

describe("modal dialogs", () => {
  it("hold at most one dialog: open replaces, close only closes its own, close-any closes any", () => {
    const kinds: readonly Exclude<ModalKind, "table">[] = [
      "command",
      "shortcuts",
      "settings",
      "agent",
    ];
    const states = {
      none: { kind: "none" },
      command: { kind: "command" },
      shortcuts: { kind: "shortcuts" },
      settings: { kind: "settings" },
      agent: { kind: "agent" },
      table: { kind: "table", table: "rates", importing: false },
    } as const;
    // Sampled with each kind as the event's own: once matching the open dialog, once not.
    for (const kind of kinds) {
      const mismatches = checkTransitions<Modal, ModalEvent>({
        transition: nextModal,
        states,
        events: {
          open: { type: "open", kind },
          close: { type: "close", kind },
          "close-any": { type: "close-any" },
          "open-table": { type: "open-table", table: "rates", importing: false },
        },
        expected: (from, type) => {
          switch (type) {
            case "open":
              return from === kind ? "same" : kind;
            case "close":
              return from === kind ? "none" : "same";
            case "close-any":
              return from === "none" ? "same" : "none";
            case "open-table":
              return "table";
          }
        },
      });
      expect(mismatches, kind).toEqual([]);
    }
  });
});
