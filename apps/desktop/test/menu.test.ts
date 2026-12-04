import type { MenuItemConstructorOptions } from "electron";
import { describe, expect, it } from "vitest";
import eclipse from "../../web/keymaps/eclipse.json" with { type: "json" };
import keymap from "../../web/keymaps/torvel.json" with { type: "json" };
import { en as labels } from "../../web/src/locales/en.gen.ts";
import { COMMAND_IDS, type CommandId, isCommandId } from "../../web/src/workspace/command-ids.ts";
import type { MenuItemState } from "../src/bridge.ts";
import { commandLabels, menuTemplate, toAccelerator } from "../src/menu.ts";

function items(template: MenuItemConstructorOptions[]): MenuItemConstructorOptions[] {
  return template.flatMap((m) => [
    m,
    ...(Array.isArray(m.submenu) ? items(m.submenu as MenuItemConstructorOptions[]) : []),
  ]);
}

const keysOf = (map: Record<string, unknown>, id: CommandId): string[] => {
  const v = map[id];
  return typeof v === "string" ? [v] : Array.isArray(v) ? (v as string[]) : [];
};

/** What the renderer reports for every command under a keymap profile. */
const reported = (map: Record<string, unknown>, extra: Partial<MenuItemState> = {}) =>
  new Map(
    COMMAND_IDS.map((id) => [
      id,
      { id, label: `L:${id}`, keys: keysOf(map, id), enabled: true, checked: false, ...extra },
    ]),
  );

describe("native menu", () => {
  const ran: string[] = [];
  const opened: string[] = [];
  const base = {
    isDev: false,
    keymap,
    labels: commandLabels(labels),
    run: (id: string) => ran.push(id),
    text: {
      newFromSample: "New from Sample",
      openRecent: "Open Recent",
      noRecent: "None",
      missing: "missing",
    },
    recent: [],
    openRecent: (path: string) => opened.push(path),
  };
  const template = menuTemplate({ ...base, isMac: true });
  const commands = items(template).filter((i) => i.id !== undefined);

  it("lists every workspace command exactly once", () => {
    const ids = commands.map((c) => c.id).sort();
    expect(ids).toEqual([...COMMAND_IDS].sort());
  });

  it("shows the default keymap and catalog labels before the window reports", () => {
    expect(commands.find((c) => c.id === "run.toggle")).toMatchObject({
      label: "Run model",
      accelerator: "F5",
      registerAccelerator: false,
    });
    expect(commands.find((c) => c.id === "edit.redo")?.accelerator).toBe(
      "CommandOrControl+Shift+Z",
    );
  });

  // Regression: with the Eclipse-style profile active the menu still showed ⌘⇧Z for Redo.
  it("shows every command with the active profile's accelerator and the window's label", () => {
    const live = items(menuTemplate({ ...base, isMac: true, state: reported(eclipse) }));
    for (const id of COMMAND_IDS) {
      const item = live.find((c) => c.id === id);
      const key = keysOf(eclipse, id)[0];
      expect(item?.label, id).toBe(`L:${id}`);
      expect(item?.accelerator, id).toBe(key === undefined ? undefined : toAccelerator(key));
    }
    expect(live.find((c) => c.id === "edit.redo")?.accelerator).toBe("CommandOrControl+Y");
  });

  it("follows the run: the toggle reads as the window says (Pause run while running)", () => {
    const state = reported(keymap);
    state.set("run.toggle", { ...(state.get("run.toggle") as MenuItemState), label: "Pause run" });
    const live = items(menuTemplate({ ...base, isMac: true, state }));
    expect(live.find((c) => c.id === "run.toggle")?.label).toBe("Pause run");
  });

  it("never registers accelerators, so the renderer's keymap owns the keys", () => {
    expect(commands.every((c) => c.registerAccelerator !== true)).toBe(true);
  });

  it("sends the command id to the renderer when clicked, and only ids the workspace knows", () => {
    ran.length = 0;
    for (const c of commands) (c.click as () => void)();
    expect(ran.length).toBe(commands.length);
    expect(ran.filter((id) => !isCommandId(id))).toEqual([]);
  });

  it("starts with every command enabled and every toggle unchecked", () => {
    expect(commands.every((c) => c.enabled === true)).toBe(true);
    expect(commands.find((c) => c.id === "view.toggleDock")).toMatchObject({
      type: "checkbox",
      checked: false,
    });
    expect(commands.find((c) => c.id === "view.process")?.type).toBe("radio");
    expect(commands.find((c) => c.id === "run.step")?.checked).toBeUndefined();
  });

  it("shows the renderer's enabled and checked state", () => {
    const state = reported(keymap);
    const set = (id: CommandId, patch: Partial<MenuItemState>) =>
      state.set(id, { ...(state.get(id) as MenuItemState), ...patch });
    set("run.step", { enabled: false });
    set("view.toggleDock", { checked: true });
    set("view.layout", { checked: true });
    const live = items(menuTemplate({ ...base, isMac: true, state }));
    expect(live.find((c) => c.id === "run.step")?.enabled).toBe(false);
    expect(live.find((c) => c.id === "view.toggleDock")?.checked).toBe(true);
    expect(live.find((c) => c.id === "view.layout")?.checked).toBe(true);
    expect(live.find((c) => c.id === "view.process")?.checked).toBe(false);
  });

  it("puts Settings… in the macOS app menu with ⌘, and in File elsewhere", () => {
    const app = template[0];
    expect(app?.role).toBe("appMenu");
    const appItems = app?.submenu as MenuItemConstructorOptions[];
    expect(appItems.find((i) => i.id === "view.settings")?.accelerator).toBe("CommandOrControl+,");
    const win = menuTemplate({ ...base, isMac: false });
    const file = win.find((m) => m.label === "File")?.submenu as MenuItemConstructorOptions[];
    expect(file.some((i) => i.id === "view.settings")).toBe(true);
  });

  it("copies blocks from Edit, and keeps hidden text roles so fields still copy and paste", () => {
    const edit = template.find((m) => m.label === "Edit")?.submenu as MenuItemConstructorOptions[];
    expect(edit.filter((i) => i.id).map((i) => i.id)).toEqual(
      expect.arrayContaining(["edit.cut", "edit.copy", "edit.paste"]),
    );
    const roles = edit.filter((i) => i.role);
    expect(roles.map((i) => i.role)).toEqual(
      expect.arrayContaining(["undo", "redo", "cut", "copy", "paste", "selectAll"]),
    );
    expect(roles.every((i) => i.visible === false)).toBe(true);
    expect(template.some((m) => m.role === "windowMenu")).toBe(true);
  });

  it("leaves ⌘= / ⌘− / ⌘0 to the canvas zoom commands, not Electron's page zoom", () => {
    const view = template.find((m) => m.label === "View")?.submenu as MenuItemConstructorOptions[];
    const roles = view.map((i) => i.role).filter(Boolean);
    for (const r of ["zoomIn", "zoomOut", "resetZoom"]) expect(roles).not.toContain(r);
    expect(view.find((i) => i.id === "view.zoomIn")?.accelerator).toBe("CommandOrControl+=");
    expect(view.find((i) => i.id === "view.zoomReset")?.accelerator).toBe("CommandOrControl+0");
  });

  it("has the standard File menu: New, New from Sample, Open, Open Recent, Save, Save As", () => {
    const file = template.find((m) => m.label === "File")?.submenu as MenuItemConstructorOptions[];
    const labelsOrIds = file.filter((i) => i.type !== "separator").map((i) => i.id ?? i.label);
    expect(labelsOrIds.slice(0, 6)).toEqual([
      "project.new",
      "New from Sample",
      "project.open",
      "Open Recent",
      "project.save",
      "project.saveAs",
    ]);
    const accel = (id: string) => commands.find((c) => c.id === id)?.accelerator;
    expect([accel("project.new"), accel("project.open"), accel("project.saveAs")]).toEqual([
      "CommandOrControl+N",
      "CommandOrControl+O",
      "CommandOrControl+Shift+S",
    ]);
  });

  it("lists recent projects, opening one on click and greying out a missing folder", () => {
    const withRecent = menuTemplate({
      ...base,
      isMac: true,
      recent: [
        { path: "/work/line-2", name: "Line 2", exists: true },
        { path: "/gone", name: "Old line", exists: false },
      ],
    });
    const file = withRecent.find((m) => m.label === "File")
      ?.submenu as MenuItemConstructorOptions[];
    const recent = file.find((i) => i.label === "Open Recent")
      ?.submenu as MenuItemConstructorOptions[];
    expect(recent.map((i) => [i.label, i.enabled])).toEqual([
      ["Line 2", true],
      ["Old line — missing", false],
    ]);
    recent[0]?.click?.({} as never, undefined, {} as never);
    expect(opened).toEqual(["/work/line-2"]);
    const empty = template.find((m) => m.label === "File")?.submenu as MenuItemConstructorOptions[];
    const none = empty.find((i) => i.label === "Open Recent")
      ?.submenu as MenuItemConstructorOptions[];
    expect(none.map((i) => [i.label, i.enabled])).toEqual([["None", false]]);
  });

  it("translates keys Electron can show", () => {
    expect(toAccelerator("Mod+1")).toBe("CommandOrControl+1");
    expect(toAccelerator("Mod+,")).toBe("CommandOrControl+,");
    expect(toAccelerator("?")).toBeUndefined();
    // The keymap names arrows as the DOM does; Electron calls them Left, Right, Up, Down.
    expect(toAccelerator("Shift+ArrowLeft")).toBe("Shift+Left");
    expect(toAccelerator("ArrowRight")).toBe("Right");
  });
});
