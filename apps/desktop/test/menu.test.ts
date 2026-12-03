import type { MenuItemConstructorOptions } from "electron";
import { describe, expect, it } from "vitest";
import keymap from "../../web/keymaps/unbuilt.json" with { type: "json" };
import labels from "../../web/src/locales/en.json" with { type: "json" };
import { isCommandId } from "../../web/src/workspace/command-ids.ts";
import { menuTemplate, toAccelerator } from "../src/menu.ts";

function items(template: MenuItemConstructorOptions[]): MenuItemConstructorOptions[] {
  return template.flatMap((m) => [
    m,
    ...(Array.isArray(m.submenu) ? items(m.submenu as MenuItemConstructorOptions[]) : []),
  ]);
}

describe("native menu", () => {
  const ran: string[] = [];
  const template = menuTemplate({
    isMac: true,
    isDev: false,
    keymap,
    labels,
    run: (id) => ran.push(id),
  });
  const commands = items(template).filter((i) => i.id !== undefined);

  it("mirrors every command of the web keymap with its label and shortcut", () => {
    const bound = Object.keys(keymap).filter((k) => !k.startsWith("_"));
    expect(commands.map((c) => c.id).sort()).toEqual(expect.arrayContaining(bound.sort()));
    const run = commands.find((c) => c.id === "run.toggle");
    expect(run).toMatchObject({
      label: "Run model",
      accelerator: "F5",
      registerAccelerator: false,
    });
    expect(commands.find((c) => c.id === "edit.redo")?.accelerator).toBe(
      "CommandOrControl+Shift+Z",
    );
  });

  it("never registers accelerators, so the renderer's keymap owns the keys", () => {
    expect(commands.every((c) => c.registerAccelerator !== true)).toBe(true);
  });

  it("sends the command id to the renderer when clicked", () => {
    const save = commands.find((c) => c.id === "project.save");
    const click = save?.click as (() => void) | undefined;
    click?.();
    expect(ran).toEqual(["project.save"]);
  });

  it("only ever sends ids the workspace knows as commands", () => {
    ran.length = 0;
    for (const c of commands) (c.click as () => void)();
    expect(ran.length).toBe(commands.length);
    expect(ran.filter((id) => !isCommandId(id))).toEqual([]);
  });

  it("translates keys Electron can show", () => {
    expect(toAccelerator("Mod+1")).toBe("CommandOrControl+1");
    expect(toAccelerator("?")).toBeUndefined();
  });
});
