import type { MenuItemConstructorOptions } from "electron";
import type { CommandId } from "../../web/src/workspace/command-ids.ts";

export type Keymap = Readonly<Record<string, string | readonly string[]>>;
export type Labels = Readonly<Record<string, string>>;

export interface MenuOptions {
  readonly isMac: boolean;
  readonly isDev: boolean;
  /** The web app's default keymap (apps/web/keymaps/unbuilt.json). */
  readonly keymap: Keymap;
  /** The web app's message catalog; command labels live at `cmd.<id>`. */
  readonly labels: Labels;
  /** Runs a workspace command in the renderer. */
  readonly run: (commandId: CommandId) => void;
}

const GROUPS = {
  file: ["project.save"],
  edit: [
    "edit.undo",
    "edit.redo",
    "|",
    "edit.duplicate",
    "edit.rename",
    "edit.delete",
    "|",
    "edit.selectAll",
    "edit.deselect",
  ],
  view: [
    "view.process",
    "view.layout",
    "view.3d",
    "view.experiments",
    "view.results",
    "|",
    "view.toggleProjects",
    "view.toggleDock",
    "view.commandPalette",
    "view.theme",
    "|",
    "view.split",
    "view.labels",
    "camera.fitScene",
    "camera.frameSelection",
    "camera.topView",
    "camera.orbitLeft",
    "camera.orbitRight",
    "camera.projection",
  ],
  run: ["run.toggle", "run.step", "run.stop"],
  help: ["view.shortcuts"],
} as const satisfies Readonly<Record<string, readonly (CommandId | "|")[]>>;

/** `Mod+Shift+Z` → `CommandOrControl+Shift+Z`. Keys Electron cannot show (like "?") get none. */
export function toAccelerator(key: string): string | undefined {
  if (key.length === 1 && !/[a-z0-9]/i.test(key)) return undefined;
  return key
    .split("+")
    .map((part) => (part === "Mod" ? "CommandOrControl" : part))
    .join("+");
}

/**
 * The native menu, mirroring the workspace's command ids. Accelerators are
 * shown but not registered: the renderer's keymap handles the keys, so typing
 * in a field keeps working and shortcuts stay rebindable in one place.
 */
export function menuTemplate(o: MenuOptions): MenuItemConstructorOptions[] {
  const item = (id: CommandId | "|"): MenuItemConstructorOptions => {
    if (id === "|") return { type: "separator" };
    const bound = o.keymap[id];
    const key = Array.isArray(bound) ? bound[0] : bound;
    const accelerator = typeof key === "string" ? toAccelerator(key) : undefined;
    return {
      id,
      label: o.labels[`cmd.${id}`] ?? id,
      ...(accelerator === undefined ? {} : { accelerator, registerAccelerator: false }),
      click: () => o.run(id),
    };
  };
  const group = (ids: readonly (CommandId | "|")[]) => ids.map(item);
  return [
    ...(o.isMac ? [{ role: "appMenu" as const }] : []),
    {
      label: "File",
      submenu: [
        ...group(GROUPS.file),
        { type: "separator" },
        o.isMac ? { role: "close" } : { role: "quit" },
      ],
    },
    {
      label: "Edit",
      submenu: [
        ...group(GROUPS.edit.slice(0, 2)),
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { type: "separator" },
        ...group(GROUPS.edit.slice(3)),
      ],
    },
    {
      label: "View",
      submenu: [
        ...group(GROUPS.view),
        { type: "separator" },
        ...(o.isDev ? [{ role: "reload" as const }, { role: "toggleDevTools" as const }] : []),
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { type: "separator" },
        { role: "togglefullscreen" },
      ],
    },
    { label: "Run", submenu: group(GROUPS.run) },
    ...(o.isMac ? [{ role: "windowMenu" as const }] : []),
    {
      role: "help",
      submenu: [...group(GROUPS.help), ...(o.isMac ? [] : [{ role: "about" as const }])],
    },
  ];
}
