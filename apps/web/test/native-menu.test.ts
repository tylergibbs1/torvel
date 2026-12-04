import { Play } from "lucide-react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MenuItemState } from "../src/data/desktop.ts";
import type { CommandSpec } from "../src/workspace/commands.tsx";
import { menuState, menuStateSender } from "../src/workspace/native-menu.ts";

const spec = (id: CommandSpec["id"], ok: boolean, checked?: boolean): CommandSpec => ({
  id,
  label: `L:${id}`,
  icon: Play,
  scope: "ui",
  keys: ["F6"],
  enabled: ok ? { ok: true } : { ok: false, reason: "no" },
  ...(checked === undefined ? {} : { checked }),
  run: () => {},
});

afterEach(() => {
  vi.useRealTimers();
});

describe("native menu state", () => {
  it("mirrors each command's label, active keys, enabled and checked state", () => {
    expect(menuState([spec("run.step", false), spec("view.toggleDock", true, true)])).toEqual([
      { id: "run.step", label: "L:run.step", keys: ["F6"], enabled: false, checked: false },
      {
        id: "view.toggleDock",
        label: "L:view.toggleDock",
        keys: ["F6"],
        enabled: true,
        checked: true,
      },
    ]);
  });

  it("sends one update per burst, and nothing when the state did not change", () => {
    vi.useFakeTimers();
    const sent: (readonly MenuItemState[])[] = [];
    const sender = menuStateSender((items) => sent.push(items), 100);
    sender.update([spec("run.step", true)]);
    sender.update([spec("run.step", false)]);
    vi.advanceTimersByTime(100);
    expect(sent).toEqual([
      [{ id: "run.step", label: "L:run.step", keys: ["F6"], enabled: false, checked: false }],
    ]);
    sender.update([spec("run.step", false)]);
    vi.advanceTimersByTime(100);
    expect(sent.length).toBe(1);
    sender.dispose();
  });
});
