import { describe, expect, it } from "vitest";
import { desktopActions } from "../src/data/desktop.ts";
import type { CommandSpec } from "../src/workspace/commands.tsx";
import { runCommand } from "../src/workspace/dispatch.ts";

const spec = (id: CommandSpec["id"], ok: boolean, ran: string[]): CommandSpec =>
  ({
    id,
    label: id,
    keys: [],
    scope: "ui",
    enabled: ok ? { ok: true } : { ok: false, reason: "no" },
    run: () => ran.push(id),
  }) as unknown as CommandSpec;

describe("one dispatch for menu, shortcuts and palette", () => {
  it("runs an enabled command by id and refuses unknown or disabled ones", () => {
    const ran: string[] = [];
    const commands = [spec("project.save", true, ran), spec("edit.undo", false, ran)];
    expect(runCommand(commands, "project.save")).toBe(true);
    expect(runCommand(commands, "edit.undo")).toBe(false);
    expect(runCommand(commands, "file.quit")).toBe(false);
    expect(runCommand(commands, 42)).toBe(false);
    expect(ran).toEqual(["project.save"]);
  });

  it("runs desktop menu picks through the same dispatch", () => {
    const ran: string[] = [];
    let deliver: (id: string) => void = () => {};
    const bridge = desktopActions({
      torvel: {
        openProjectDir: async () => null,
        saveProjectDir: async () => null,
        revealInFolder: async () => {},
        onCommand: (l: (id: string) => void) => {
          deliver = l;
          return () => {};
        },
      },
    });
    if (bridge === null) throw new Error("bridge not recognised");
    const commands = [spec("view.results", true, ran)];
    bridge.onCommand((id) => runCommand(commands, id));
    deliver("view.results");
    expect(ran).toEqual(["view.results"]);
    expect(desktopActions({})).toBeNull();
  });
});
