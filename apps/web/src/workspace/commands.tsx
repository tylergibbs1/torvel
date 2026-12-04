import { type IconName, useToast } from "@torvel/ui";
import { useMemo } from "react";
import { type ProjectAccess, source } from "../data/source.ts";
import { isLiveStatus } from "../data/status-sets.ts";
import { t } from "../locales/t.ts";
import { blockClipboard, useClipboard } from "../state/clipboard.ts";
import { useServerConnection } from "../state/connection-store.ts";
import { canRedo, canUndo } from "../state/history.ts";
import { useModel, useModelStore } from "../state/model-store.ts";
import { panelCollapsed } from "../state/panels.ts";
import { useProblems } from "../state/problems-store.ts";
import { useRun } from "../state/run-store.ts";
import { useUi, type WorkspaceTab } from "../state/ui-store.ts";
import { useViewLayout } from "../state/view-layout.ts";
import { footprintCommands } from "./canvas/footprint-commands.ts";
import { showsShortcutHud, spatialCommands } from "./canvas/spatial-commands.ts";
import { useSpatial } from "./canvas/spatial-store.ts";
import { addTable } from "./data/add-table.ts";
import { type CommandId, KEYMAPS } from "./keymap.ts";
import { spaceCommands } from "./layout/space/commands.ts";
import { useShownLevel } from "./layout/space/levels.ts";
import { useSpace } from "./layout/space/space-store.ts";
import { movementCommands } from "./movement/commands.ts";
import { useMovement } from "./movement/movement-store.ts";
import { hasDrawnMovement } from "./movement/run.ts";
import {
  newFromSample,
  newProject,
  openFolder,
  startOpen,
  startSaveAs,
} from "./project-actions.ts";
import { saveProject } from "./save.ts";
import { redoStep, undoStep } from "./server-undo.ts";
import { timelineCommands } from "./timeline/commands.ts";
import { useTimeline } from "./timeline/timeline-store.ts";

export type Enabled = { ok: true } | { ok: false; reason: string };
/** A command's state as a kit menu entry's `disabled`: a disabled entry always carries its reason. */
export const disabledEntry = (e: Enabled) => (e.ok ? {} : { disabled: { reason: e.reason } });
const OK: Enabled = { ok: true };
const no = (reason: string): Enabled => ({ ok: false, reason });

/** Whether the open document may be edited: off, with the reason, in viewer mode. */
function editing(access: ProjectAccess): Enabled {
  return access.kind === "edit" ? OK : no(t("viewer.editReason"));
}

/** Edits off in viewer mode: every edit control reads this, so a viewer sees why. */
export const useEditing = (): Enabled => editing(useModel((s) => s.access));

/**
 * Local command catalog shaped like @torvel/commands' CommandSpec. Toolbar, ⌘K palette and
 * shortcuts all read this list, so swapping in the server's catalog later is one change.
 */
export interface CommandSpec {
  id: CommandId;
  label: string;
  icon: IconName;
  /**
   * `edit` changes the open document, so it is off in viewer mode (with the reason); `project`
   * opens, creates or switches projects, which a viewer may do.
   */
  scope: "read" | "edit" | "project" | "run" | "export" | "ui";
  /** On the toolbar: `help` is the tooltip body, `help.<id>` in the catalog (what, then when). */
  toolbar?: { group: "run" | "edit" | "view"; order: number; help: string };
  keys: readonly string[];
  /** Usable while typing in a text field (function keys, save, palette). */
  global?: boolean;
  enabled: Enabled;
  /** For commands that show or hide something (or pick the current tab): whether it is on now. */
  checked?: boolean;
  run: () => void;
}

export const RUN_HORIZON_SECONDS = 8 * 3600;
export const RUN_SEED = 20261202;

const VIEW: readonly { id: CommandId; tab: WorkspaceTab; icon: IconName; label: () => string }[] = [
  { id: "view.process", tab: "process", icon: "flowchart", label: () => t("cmd.view.process") },
  { id: "view.layout", tab: "layout", icon: "floor-plan", label: () => t("cmd.view.layout") },
  { id: "view.3d", tab: "3d", icon: "cube", label: () => t("cmd.view.3d") },
  { id: "view.dynamics", tab: "dynamics", icon: "flowchart", label: () => t("cmd.view.dynamics") },
  {
    id: "view.experiments",
    tab: "experiments",
    icon: "experiment",
    label: () => t("cmd.view.experiments"),
  },
  { id: "view.results", tab: "results", icon: "chart-bars", label: () => t("cmd.view.results") },
];

export function useCommands(): readonly CommandSpec[] {
  const store = useModelStore();
  const toast = useToast();
  const status = useRun((s) => s.slow?.status ?? null);
  const undoable = useModel((s) => canUndo(s.history));
  const redoable = useModel((s) => canRedo(s.history));
  const revision = useModel((s) => s.project.revision);
  const dirty = useModel((s) => s.history.present !== s.save.saved);
  const selection = useUi((s) => s.selection);
  const tab = useUi((s) => s.tab);
  const split = useViewLayout((s) => s.split);
  const panels = useUi((s) => s.panels);
  const minimap = useSpatial((s) => s.minimap);
  const dockTab = useUi((s) => s.dockTab);
  const timelineView = useTimeline((s) => s.view);
  const playhead = useTimeline((s) => s.playhead);
  const connection = useServerConnection();
  const keymap = KEYMAPS[useUi((s) => s.keymap)];
  const copied = useClipboard((s) => s.copied);
  const problems = useProblems((s) => s.problems);
  const errors = useMemo(() => problems.filter((p) => p.severity === "error"), [problems]);
  const drawnMovement = useModel((s) => hasDrawnMovement(s.history.present));
  const tool = useMovement((s) => s.tool);
  const density = useMovement((s) => s.density);
  const movementRun = useMovement((s) => s.playback.kind);
  const access = useModel((s) => s.access);
  const spaceTool = useSpace((s) => s.tool);
  const level = useShownLevel();
  const hasPlan = useModel((s) =>
    s.history.present.space.underlays.some((u) => (u.level ?? null) === level),
  );

  return useMemo(() => {
    const ui = () => useUi.getState();
    const model = () => store.getState();
    const blocksSelected = selection.filter((id) => model().history.present.blocks[id]);
    const active = isLiveStatus(status);
    // Opening and saving elsewhere go through the local server; the offline sample has none.
    const projects = source.projects === null ? no(t("projects.needsServer")) : OK;

    const start = () => {
      if (errors.length > 0) {
        ui().setDockTab("problems");
        toast({
          title: t("run.blocked", { count: errors.length }),
          description: errors[0]?.message ?? "",
        });
        return;
      }
      source.startRun(model().history.present, {
        scenario: ui().scenario,
        horizonSeconds: RUN_HORIZON_SECONDS,
        seed: RUN_SEED,
      });
    };

    const list: Omit<CommandSpec, "keys">[] = [
      {
        id: "run.toggle",
        label:
          status === "running"
            ? t("cmd.run.pause")
            : status === "paused"
              ? t("cmd.run.resume")
              : t("cmd.run.toggle"),
        icon: status === "running" ? "pause" : "play",
        scope: "run",
        toolbar: { group: "run", order: 0, help: t("help.run.toggle") },
        global: true,
        enabled:
          status === "starting"
            ? no(t("run.startingReason"))
            : errors.length > 0 && !active
              ? no(t("run.blockedReason", { count: errors.length }))
              : OK,
        run: () =>
          status === "running"
            ? source.pauseRun()
            : status === "paused"
              ? source.resumeRun()
              : start(),
      },
      {
        id: "run.step",
        label: t("cmd.run.step"),
        icon: "step-forward",
        scope: "run",
        toolbar: { group: "run", order: 1, help: t("help.run.step") },
        global: true,
        enabled:
          status === "completed"
            ? no(t("run.completedReason"))
            : errors.length > 0 && !active
              ? no(t("run.blockedReason", { count: errors.length }))
              : OK,
        run: () => {
          if (!active) {
            start();
            source.pauseRun();
          }
          source.stepRun();
        },
      },
      {
        id: "run.stop",
        label: t("cmd.run.stop"),
        icon: "stop",
        scope: "run",
        toolbar: { group: "run", order: 2, help: t("help.run.stop") },
        global: true,
        enabled: active ? OK : no(t("run.notRunningReason")),
        run: () => source.stopRun(),
      },
      {
        id: "project.save",
        label: t("cmd.project.save"),
        icon: "save",
        scope: "edit",
        global: true,
        enabled: dirty ? OK : no(t("save.cleanReason", { revision })),
        run: () => void saveProject(store),
      },
      {
        id: "project.saveAs",
        label: t("cmd.project.saveAs"),
        icon: "save",
        scope: "edit",
        global: true,
        enabled: projects,
        run: () => void startSaveAs(store),
      },
      {
        id: "project.new",
        label: t("cmd.project.new"),
        icon: "file-plus",
        scope: "project",
        global: true,
        enabled: projects,
        run: () => void newProject(store),
      },
      {
        id: "project.open",
        label: t("cmd.project.open"),
        icon: "folder-open",
        scope: "project",
        global: true,
        enabled: projects,
        run: () => void startOpen(store),
      },
      {
        id: "project.openReadOnly",
        label: t("cmd.project.openReadOnly"),
        icon: "lock",
        scope: "project",
        enabled: projects,
        run: () => void startOpen(store, { readOnly: true }),
      },
      {
        id: "project.openForEditing",
        label: t("cmd.project.openForEditing"),
        icon: "edit",
        scope: "project",
        enabled: access.kind === "view" ? projects : no(t("viewer.alreadyEditing")),
        run: () => {
          if (access.kind === "view") void openFolder(store, access.dir);
        },
      },
      {
        id: "project.sample.productionLine",
        label: t("cmd.project.sample.productionLine"),
        icon: "book",
        scope: "project",
        enabled: projects,
        run: () => void newFromSample(store, "production-line"),
      },
      {
        id: "project.sample.warehouse",
        label: t("cmd.project.sample.warehouse"),
        icon: "book",
        scope: "project",
        enabled: projects,
        run: () => void newFromSample(store, "warehouse"),
      },
      {
        id: "project.sample.shiftChange",
        label: t("cmd.project.sample.shiftChange"),
        icon: "book",
        scope: "project",
        enabled: projects,
        run: () => void newFromSample(store, "shift-change"),
      },
      {
        id: "project.sample.siteEntrance",
        label: t("cmd.project.sample.siteEntrance"),
        icon: "book",
        scope: "project",
        enabled: projects,
        run: () => void newFromSample(store, "site-entrance"),
      },
      {
        id: "edit.undo",
        label: t("cmd.edit.undo"),
        icon: "undo",
        scope: "edit",
        toolbar: { group: "edit", order: 0, help: t("help.edit.undo") },
        enabled: undoable ? OK : no(t("edit.nothingToUndo")),
        run: () => undoStep(store, toast),
      },
      {
        id: "edit.redo",
        label: t("cmd.edit.redo"),
        icon: "redo",
        scope: "edit",
        toolbar: { group: "edit", order: 1, help: t("help.edit.redo") },
        enabled: redoable ? OK : no(t("edit.nothingToRedo")),
        run: () => redoStep(store, toast),
      },
      {
        id: "edit.cut",
        label: t("cmd.edit.cut"),
        icon: "cut",
        scope: "edit",
        enabled: blocksSelected.length ? OK : no(t("edit.selectFirst")),
        run: () => {
          const clip = blockClipboard(model().history.present, blocksSelected);
          if (!clip) return;
          useClipboard.getState().copy(clip);
          model().deleteObjects(clip.ids);
          ui().select([]);
        },
      },
      {
        id: "edit.copy",
        label: t("cmd.edit.copy"),
        icon: "copy",
        scope: "ui",
        enabled: blocksSelected.length ? OK : no(t("edit.selectFirst")),
        run: () => {
          const clip = blockClipboard(model().history.present, blocksSelected);
          if (clip) useClipboard.getState().copy(clip);
        },
      },
      {
        id: "edit.paste",
        label: t("cmd.edit.paste"),
        icon: "paste",
        scope: "edit",
        enabled: copied ? OK : no(t("edit.nothingToPaste")),
        run: () => {
          if (copied) ui().select(model().paste(copied));
        },
      },
      {
        id: "edit.duplicate",
        label: t("cmd.edit.duplicate"),
        icon: "duplicate",
        scope: "edit",
        enabled: blocksSelected.length ? OK : no(t("edit.selectFirst")),
        run: () => ui().select(model().duplicate(blocksSelected)),
      },
      {
        id: "edit.rename",
        label: t("cmd.edit.rename"),
        icon: "edit",
        scope: "edit",
        enabled: blocksSelected.length === 1 ? OK : no(t("edit.selectOne")),
        run: () => {
          if (ui().tab !== "process") ui().setTab("process");
          ui().setRenaming(blocksSelected[0] ?? null);
        },
      },
      {
        id: "edit.delete",
        label: t("cmd.edit.delete"),
        icon: "trash",
        scope: "edit",
        enabled: selection.length ? OK : no(t("edit.selectFirst")),
        run: () => {
          model().deleteObjects(selection);
          ui().select([]);
        },
      },
      {
        id: "edit.insert",
        label: t("cmd.edit.insert"),
        icon: "plus",
        scope: "edit",
        enabled: OK,
        run: () => ui().setCommandOpen(true, "insert"),
      },
      {
        id: "data.newTable",
        label: t("cmd.data.newTable"),
        icon: "table",
        scope: "edit",
        enabled: OK,
        run: () => addTable(store, false),
      },
      {
        id: "data.importTable",
        label: t("cmd.data.importTable"),
        icon: "file-plus",
        scope: "edit",
        enabled: OK,
        run: () => addTable(store, true),
      },
      {
        id: "edit.selectAll",
        label: t("cmd.edit.selectAll"),
        icon: "pointer",
        scope: "ui",
        enabled: OK,
        run: () => ui().select(model().history.present.order),
      },
      {
        id: "edit.deselect",
        label: t("cmd.edit.deselect"),
        icon: "select-area",
        scope: "ui",
        enabled: OK,
        run: () => ui().select([]),
      },
      ...VIEW.map((v) => ({
        id: v.id,
        label: v.label(),
        icon: v.icon,
        scope: "ui" as const,
        global: true,
        enabled: OK,
        checked: tab === v.tab,
        run: () => ui().setTab(v.tab),
      })),
      {
        id: "view.toggleProjects",
        label: t("cmd.view.toggleProjects"),
        icon: "panel-left",
        scope: "ui",
        global: true,
        enabled: OK,
        checked: !panelCollapsed(panels, "projects"),
        run: () => ui().dispatchPanels({ type: "toggle", id: "projects" }),
      },
      {
        id: "view.toggleDock",
        label: t("cmd.view.toggleDock"),
        icon: "panel-bottom",
        scope: "ui",
        global: true,
        enabled: OK,
        checked: !panelCollapsed(panels, "dock"),
        run: () => ui().dispatchPanels({ type: "toggle", id: "dock" }),
      },
      {
        id: "view.timeline",
        label: t("cmd.view.timeline"),
        icon: "timeline",
        scope: "ui",
        global: true,
        enabled: OK,
        checked: !panelCollapsed(panels, "dock") && dockTab === "timeline",
        run: () => ui().setDockTab("timeline"),
      },
      {
        id: "view.togglePalette",
        label: t("cmd.view.togglePalette"),
        icon: "panel-left-dashed",
        scope: "ui",
        global: true,
        enabled: OK,
        checked: !panelCollapsed(panels, "projects") && !panelCollapsed(panels, "palette"),
        run: () => {
          ui().dispatchPanels({ type: "setCollapsed", id: "projects", collapsed: false });
          ui().dispatchPanels({ type: "toggle", id: "palette" });
        },
      },
      {
        id: "view.toggleProperties",
        label: t("cmd.view.toggleProperties"),
        icon: "panel-right",
        scope: "ui",
        global: true,
        enabled: OK,
        checked: propertiesShown(selection, panelCollapsed(panels, "properties")),
        run: () => togglePropertiesColumn(),
      },
      {
        id: "view.commandPalette",
        label: t("cmd.view.commandPalette"),
        icon: "search",
        scope: "ui",
        toolbar: { group: "view", order: 1, help: t("help.view.commandPalette") },
        global: true,
        enabled: OK,
        run: () => ui().setCommandOpen(ui().modal.kind !== "command"),
      },
      {
        id: "view.shortcuts",
        label: t("cmd.view.shortcuts"),
        icon: "keyboard",
        scope: "ui",
        enabled: OK,
        run: () =>
          showsShortcutHud(ui().tab)
            ? useSpatial.getState().toggleHud()
            : ui().setShortcutsOpen(true),
      },
      {
        id: "view.settings",
        label: t("cmd.view.settings"),
        icon: "settings",
        scope: "ui",
        global: true,
        enabled: OK,
        run: () => ui().setSettingsOpen(true),
      },
      {
        id: "view.connectAgent",
        label: t("cmd.view.connectAgent"),
        icon: "agent",
        scope: "ui",
        enabled: OK,
        run: () => ui().setAgentOpen(true),
      },
      {
        id: "view.theme",
        label: t("cmd.view.theme"),
        icon: "theme",
        scope: "ui",
        toolbar: { group: "view", order: 0, help: t("help.view.theme") },
        enabled: OK,
        run: () => ui().setTheme(ui().theme === "dark" ? "light" : "dark"),
      },
      ...spatialCommands({
        tab,
        split,
        placedSelection: selection.filter((id) => model().history.present.layout.footprints[id]),
        minimap,
      }),
      ...footprintCommands({
        tab,
        split,
        placedSelection: selection.filter((id) => model().history.present.layout.footprints[id]),
        store,
      }),
      ...timelineCommands(status, timelineView, connection, playhead),
      ...movementCommands({
        doc: () => model().history.present,
        tab,
        tool,
        drawn: drawnMovement,
        running: movementRun === "running",
        density,
        hasRun: movementRun === "ready",
      }),
      ...spaceCommands({ store, tab, tool: spaceTool, level, hasPlan, toast }),
    ];
    const edits = editing(access);
    return list.map((c) => ({
      ...c,
      ...(c.scope === "edit" && !edits.ok ? { enabled: edits } : {}),
      ...(c.id === "view.split" ? { checked: split } : {}),
      keys: keymap[c.id] ?? [],
    }));
  }, [
    store,
    toast,
    status,
    undoable,
    redoable,
    revision,
    dirty,
    selection,
    keymap,
    copied,
    errors,
    tab,
    split,
    panels,
    minimap,
    dockTab,
    timelineView,
    playhead,
    connection,
    drawnMovement,
    tool,
    density,
    movementRun,
    access,
    spaceTool,
    level,
    hasPlan,
  ]);
}

/**
 * Properties shows while something is selected or while the user keeps it open (its panel entry
 * is not collapsed). Toggling closes both ways in, so the column really goes away.
 */
export function propertiesShown(selection: readonly string[], collapsed: boolean): boolean {
  return selection.length > 0 || !collapsed;
}

function togglePropertiesColumn() {
  const ui = useUi.getState();
  const collapsed = panelCollapsed(ui.panels, "properties");
  if (propertiesShown(ui.selection, collapsed)) {
    ui.select([]);
    ui.dispatchPanels({ type: "setCollapsed", id: "properties", collapsed: true });
  } else ui.dispatchPanels({ type: "setCollapsed", id: "properties", collapsed: false });
}

export function findCommand(list: readonly CommandSpec[], id: CommandId): CommandSpec {
  const c = list.find((x) => x.id === id);
  if (!c) throw new Error(`command ${id} missing from catalog`);
  return c;
}
