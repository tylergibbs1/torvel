import type { MenuItemConstructorOptions } from "electron";
import type { CommandId } from "../../web/src/workspace/command-ids.ts";
import type { MenuItemState } from "./bridge.ts";

export type Keymap = Readonly<Record<string, string | readonly string[]>>;
export type Labels = Readonly<Partial<Record<CommandId, string>>>;

export interface MenuOptions {
  readonly isMac: boolean;
  readonly isDev: boolean;
  /** The web app's default keymap, shown until the window reports its active profile. */
  readonly keymap: Keymap;
  /** Command labels from the catalog (`cmd.<id>`), shown until the window reports its own. */
  readonly labels: Labels;
  /** Runs a workspace command in the renderer. */
  readonly run: (commandId: CommandId) => void;
  /** What the renderer last reported: label, keys of the active profile, enabled and checked. */
  readonly state?: ReadonlyMap<CommandId, MenuItemState>;
  /** Recently opened projects, newest first, as the window last reported them. */
  readonly recent: readonly RecentMenuItem[];
  /** Opens a recent project in the renderer (through its unsaved-changes guard). */
  readonly openRecent: (path: string) => void;
  /** Words for the File menu's submenus, from the catalog. */
  readonly text: {
    readonly newFromSample: string;
    readonly openRecent: string;
    readonly noRecent: string;
    readonly missing: string;
  };
}

export interface RecentMenuItem {
  readonly path: string;
  readonly name: string;
  readonly exists: boolean;
}

/** `cmd.<id>` strings of the message catalog, keyed by command id. */
export function commandLabels(catalog: Readonly<Record<string, unknown>>): Labels {
  return Object.fromEntries(
    Object.entries(catalog).flatMap(([k, v]) =>
      k.startsWith("cmd.") && typeof v === "string" ? [[k.slice(4), v]] : [],
    ),
  );
}

/** The workspace tabs: one is always the current one. */
const RADIO: ReadonlySet<CommandId> = new Set([
  "view.process",
  "view.layout",
  "view.3d",
  "view.dynamics",
  "view.experiments",
  "view.results",
]);
/** Commands that show or hide something, so the menu shows whether it is on. */
const CHECKBOX: ReadonlySet<CommandId> = new Set([
  "view.toggleProjects",
  "view.toggleDock",
  "view.togglePalette",
  "view.toggleProperties",
  "view.split",
  "view.minimap",
  "view.timeline",
  "timeline.follow",
  "movement.density",
]);

const GROUPS = {
  app: ["view.settings"],
  open: ["project.new", "project.open"],
  viewer: ["project.openReadOnly", "project.openForEditing"],
  file: ["project.save", "project.saveAs"],
  samples: [
    "project.sample.productionLine",
    "project.sample.warehouse",
    "project.sample.shiftChange",
    "project.sample.siteEntrance",
  ],
  edit: [
    "edit.undo",
    "edit.redo",
    "|",
    "edit.cut",
    "edit.copy",
    "edit.paste",
    "|",
    "edit.insert",
    "data.newTable",
    "data.importTable",
    "edit.duplicate",
    "edit.rename",
    "edit.delete",
    "|",
    "edit.nudgeLeft",
    "edit.nudgeRight",
    "edit.nudgeUp",
    "edit.nudgeDown",
    "edit.rotateClockwise",
    "edit.rotateCounterclockwise",
    "|",
    "edit.selectAll",
    "edit.deselect",
  ],
  view: [
    "view.process",
    "view.layout",
    "view.3d",
    "view.dynamics",
    "view.experiments",
    "view.results",
    "|",
    "view.toggleProjects",
    "view.toggleDock",
    "view.togglePalette",
    "view.toggleProperties",
    "view.commandPalette",
    "view.theme",
    "|",
    "view.split",
    "view.labels",
    "view.quality",
    "camera.fitScene",
    "camera.frameSelection",
    "camera.topView",
    "camera.orbitLeft",
    "camera.orbitRight",
    "camera.projection",
    "camera.followAgent",
    "|",
    "view.zoomIn",
    "view.zoomOut",
    "view.zoomReset",
    "view.minimap",
  ],
  run: [
    "run.toggle",
    "run.step",
    "run.stop",
    "|",
    "view.timeline",
    "timeline.playPause",
    "timeline.playReverse",
    "timeline.pause",
    "timeline.playForward",
    "timeline.stepBack",
    "timeline.stepForward",
    "timeline.toStart",
    "|",
    "timeline.zoomIn",
    "timeline.zoomOut",
    "timeline.zoomFit",
    "timeline.panBack",
    "timeline.panForward",
    "timeline.follow",
    "|",
    "movement.run",
    "movement.density",
  ],
  draw: [
    "movement.draw.wall",
    "movement.draw.goal",
    "movement.draw.wait",
    "movement.draw.service",
    "movement.draw.exit",
    "movement.draw.walkers",
    "movement.draw.counter",
    "|",
    "movement.draw.road",
    "movement.draw.signal",
    "movement.draw.vehicles",
    "|",
    "space.draw.aisle",
    "space.draw.oneWay",
    "space.draw.lift",
    "space.draw.wall",
    "space.draw.noGo",
    "space.draw.speedLimit",
    "space.draw.service",
    "space.draw.parking",
    "space.draw.zone",
    "|",
    "space.draw.belt",
    "space.draw.track",
    "|",
    "space.level.add",
    "space.importPlan",
    "space.draw.scale",
  ],
  help: ["view.connectAgent", "|", "view.shortcuts"],
} as const satisfies Readonly<Record<string, readonly (CommandId | "|")[]>>;

type Listed = (typeof GROUPS)[keyof typeof GROUPS][number];
/** Fails typecheck, naming the ids, when a workspace command has no place in the native menu. */
export const MENU_LISTS_EVERY_COMMAND: [Exclude<CommandId, Listed>] extends [never]
  ? true
  : { "commands missing from the native menu": Exclude<CommandId, Listed> } = true;

/** `Mod+Shift+Z` → `CommandOrControl+Shift+Z`. Keys Electron cannot show (like "?") get none. */
export function toAccelerator(key: string): string | undefined {
  if (key.length === 1 && !/[a-z0-9,]/i.test(key)) return undefined;
  return key
    .split("+")
    .map((part) => (part === "Mod" ? "CommandOrControl" : part.replace(/^Arrow/, "")))
    .join("+");
}

/**
 * Text editing in fields: the page handles these keys for blocks, and when a field has focus it
 * leaves them unhandled, so Electron passes them to these hidden roles (macOS needs a menu item
 * for ⌘C, ⌘V, ⌘Z and ⌘A to reach a text field).
 */
const TEXT_ROLES: readonly MenuItemConstructorOptions[] = (
  ["undo", "redo", "cut", "copy", "paste", "selectAll"] as const
).map((role) => ({ role, visible: false }));

/** Open Recent: one item per project (a missing folder greyed out), or one disabled "none". */
function recentItems(o: MenuOptions): MenuItemConstructorOptions[] {
  if (o.recent.length === 0) return [{ label: o.text.noRecent, enabled: false }];
  return o.recent.map((p) => ({
    label: p.exists ? p.name : `${p.name} — ${o.text.missing}`,
    toolTip: p.path,
    enabled: p.exists,
    click: () => o.openRecent(p.path),
  }));
}

/**
 * The native menu, generated from the workspace's command ids and what the window reports for
 * each (label, active keymap profile, enabled, checked). Accelerators are shown but not
 * registered: the renderer's keymap handles the keys, so they stay rebindable in one place.
 */
export function menuTemplate(o: MenuOptions): MenuItemConstructorOptions[] {
  const item = (id: CommandId | "|"): MenuItemConstructorOptions => {
    if (id === "|") return { type: "separator" };
    const live = o.state?.get(id);
    const bound = o.keymap[id];
    const keys = live?.keys ?? (typeof bound === "string" ? [bound] : (bound ?? []));
    const accelerator = keys[0] === undefined ? undefined : toAccelerator(keys[0]);
    const type = RADIO.has(id) ? "radio" : CHECKBOX.has(id) ? "checkbox" : "normal";
    return {
      id,
      type,
      label: live?.label ?? o.labels[id] ?? id,
      enabled: live?.enabled ?? true,
      ...(type === "normal" ? {} : { checked: live?.checked ?? false }),
      ...(accelerator === undefined ? {} : { accelerator, registerAccelerator: false }),
      click: () => o.run(id),
    };
  };
  const group = (ids: readonly (CommandId | "|")[]) => ids.map(item);
  const sep = { type: "separator" } as const;
  return [
    ...(o.isMac
      ? [
          {
            role: "appMenu" as const,
            submenu: [
              { role: "about" as const },
              sep,
              ...group(GROUPS.app),
              sep,
              { role: "services" as const },
              sep,
              { role: "hide" as const },
              { role: "hideOthers" as const },
              { role: "unhide" as const },
              sep,
              { role: "quit" as const },
            ],
          },
        ]
      : []),
    {
      label: "File",
      submenu: [
        item(GROUPS.open[0]),
        { label: o.text.newFromSample, submenu: group(GROUPS.samples) },
        item(GROUPS.open[1]),
        { label: o.text.openRecent, submenu: recentItems(o) },
        sep,
        ...group(GROUPS.file),
        sep,
        ...group(GROUPS.viewer),
        ...(o.isMac ? [] : [sep, ...group(GROUPS.app)]),
        sep,
        o.isMac ? { role: "close" } : { role: "quit" },
      ],
    },
    { label: "Edit", submenu: [...group(GROUPS.edit), ...TEXT_ROLES] },
    {
      label: "View",
      submenu: [
        ...group(GROUPS.view),
        sep,
        // No page-zoom roles: ⌘= / ⌘− / ⌘0 belong to the canvas zoom commands above.
        ...(o.isDev ? [{ role: "reload" as const }, { role: "toggleDevTools" as const }, sep] : []),
        { role: "togglefullscreen" },
      ],
    },
    { label: "Run", submenu: group(GROUPS.run) },
    { label: "Draw", submenu: group(GROUPS.draw) },
    ...(o.isMac ? [{ role: "windowMenu" as const }] : []),
    {
      role: "help",
      submenu: [...group(GROUPS.help), ...(o.isMac ? [] : [{ role: "about" as const }])],
    },
  ];
}
