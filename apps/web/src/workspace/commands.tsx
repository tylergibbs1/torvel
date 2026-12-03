import { useToast } from "@unbuilt/ui";
import {
  Box,
  ChartColumn,
  Copy,
  FlaskConical,
  Keyboard,
  type LucideIcon,
  Map as MapIcon,
  MousePointer2,
  PanelBottom,
  PanelLeft,
  Pause,
  Pencil,
  Play,
  Redo2,
  Save,
  Search,
  SkipForward,
  Square,
  SquareDashed,
  SunMoon,
  Trash2,
  Undo2,
  Workflow,
} from "lucide-react";
import { useMemo } from "react";
import { source } from "../data/source.ts";
import { t } from "../locales/t.ts";
import { canRedo, canUndo } from "../state/history.ts";
import { useModel, useModelStore } from "../state/model-store.ts";
import { useProblems } from "../state/problems-store.ts";
import { useRun } from "../state/run-store.ts";
import { useUi, type WorkspaceTab } from "../state/ui-store.ts";
import { useViewLayout } from "../state/view-layout.ts";
import { showsShortcutHud, spatialCommands } from "./canvas/spatial-commands.ts";
import { useSpatial } from "./canvas/spatial-store.ts";
import { type CommandId, KEYMAPS } from "./keymap.ts";
import { saveProject } from "./save.ts";

export type Enabled = { ok: true } | { ok: false; reason: string };
const OK: Enabled = { ok: true };
const no = (reason: string): Enabled => ({ ok: false, reason });

/**
 * Local command catalog shaped like @unbuilt/commands' CommandSpec. Toolbar, ⌘K palette and
 * shortcuts all read this list, so swapping in the server's catalog later is one change.
 */
export interface CommandSpec {
  id: CommandId;
  label: string;
  icon: LucideIcon;
  scope: "read" | "write" | "run" | "export" | "ui";
  toolbar?: { group: "run" | "edit" | "view"; order: number };
  keys: readonly string[];
  /** Usable while typing in a text field (function keys, save, palette). */
  global?: boolean;
  enabled: Enabled;
  run: () => void;
}

export const RUN_HORIZON_SECONDS = 8 * 3600;
export const RUN_SEED = 20261202;

const VIEW: readonly { id: CommandId; tab: WorkspaceTab; icon: LucideIcon; label: () => string }[] =
  [
    { id: "view.process", tab: "process", icon: Workflow, label: () => t("cmd.view.process") },
    { id: "view.layout", tab: "layout", icon: MapIcon, label: () => t("cmd.view.layout") },
    { id: "view.3d", tab: "3d", icon: Box, label: () => t("cmd.view.3d") },
    {
      id: "view.experiments",
      tab: "experiments",
      icon: FlaskConical,
      label: () => t("cmd.view.experiments"),
    },
    { id: "view.results", tab: "results", icon: ChartColumn, label: () => t("cmd.view.results") },
  ];

export function useCommands(): readonly CommandSpec[] {
  const store = useModelStore();
  const toast = useToast();
  const status = useRun((s) => s.slow?.status ?? null);
  const undoable = useModel((s) => canUndo(s.history));
  const redoable = useModel((s) => canRedo(s.history));
  const revision = useModel((s) => s.project.revision);
  const dirty = useModel((s) => s.history.present !== s.savedDocument);
  const selection = useUi((s) => s.selection);
  const tab = useUi((s) => s.tab);
  const split = useViewLayout((s) => s.split);
  const keymap = KEYMAPS[useUi((s) => s.keymap)];
  const problems = useProblems((s) => s.problems);
  const errors = useMemo(() => problems.filter((p) => p.severity === "error"), [problems]);

  return useMemo(() => {
    const ui = () => useUi.getState();
    const model = () => store.getState();
    const blocksSelected = selection.filter((id) => model().history.present.blocks[id]);
    const active = status === "running" || status === "paused";

    const start = () => {
      if (errors.length > 0) {
        ui().setDockTab("problems");
        toast({
          title: t("run.blocked", { n: errors.length }),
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
        icon: status === "running" ? Pause : Play,
        scope: "run",
        toolbar: { group: "run", order: 0 },
        global: true,
        enabled:
          errors.length > 0 && !active ? no(t("run.blockedReason", { n: errors.length })) : OK,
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
        icon: SkipForward,
        scope: "run",
        toolbar: { group: "run", order: 1 },
        global: true,
        enabled:
          status === "completed"
            ? no(t("run.completedReason"))
            : errors.length > 0 && !active
              ? no(t("run.blockedReason", { n: errors.length }))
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
        icon: Square,
        scope: "run",
        toolbar: { group: "run", order: 2 },
        global: true,
        enabled: status === null ? no(t("run.notRunningReason")) : OK,
        run: () => source.stopRun(),
      },
      {
        id: "project.save",
        label: t("cmd.project.save"),
        icon: Save,
        scope: "write",
        global: true,
        enabled: dirty ? OK : no(t("save.cleanReason", { revision })),
        run: () => saveProject(store),
      },
      {
        id: "edit.undo",
        label: t("cmd.edit.undo"),
        icon: Undo2,
        scope: "write",
        toolbar: { group: "edit", order: 0 },
        enabled: undoable ? OK : no(t("edit.nothingToUndo")),
        run: () => model().undo(),
      },
      {
        id: "edit.redo",
        label: t("cmd.edit.redo"),
        icon: Redo2,
        scope: "write",
        toolbar: { group: "edit", order: 1 },
        enabled: redoable ? OK : no(t("edit.nothingToRedo")),
        run: () => model().redo(),
      },
      {
        id: "edit.duplicate",
        label: t("cmd.edit.duplicate"),
        icon: Copy,
        scope: "write",
        enabled: blocksSelected.length ? OK : no(t("edit.selectFirst")),
        run: () => ui().select(model().duplicate(blocksSelected)),
      },
      {
        id: "edit.rename",
        label: t("cmd.edit.rename"),
        icon: Pencil,
        scope: "write",
        enabled: blocksSelected.length === 1 ? OK : no(t("edit.selectOne")),
        run: () => {
          if (ui().tab !== "process") ui().setTab("process");
          ui().setRenaming(blocksSelected[0] ?? null);
        },
      },
      {
        id: "edit.delete",
        label: t("cmd.edit.delete"),
        icon: Trash2,
        scope: "write",
        enabled: selection.length ? OK : no(t("edit.selectFirst")),
        run: () => {
          model().deleteObjects(selection);
          ui().select([]);
        },
      },
      {
        id: "edit.selectAll",
        label: t("cmd.edit.selectAll"),
        icon: MousePointer2,
        scope: "ui",
        enabled: OK,
        run: () => ui().select(model().history.present.order),
      },
      {
        id: "edit.deselect",
        label: t("cmd.edit.deselect"),
        icon: SquareDashed,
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
        run: () => ui().setTab(v.tab),
      })),
      {
        id: "view.toggleProjects",
        label: t("cmd.view.toggleProjects"),
        icon: PanelLeft,
        scope: "ui",
        global: true,
        enabled: OK,
        run: () => ui().dispatchPanels({ type: "toggle", id: "projects" }),
      },
      {
        id: "view.toggleDock",
        label: t("cmd.view.toggleDock"),
        icon: PanelBottom,
        scope: "ui",
        global: true,
        enabled: OK,
        run: () => ui().dispatchPanels({ type: "toggle", id: "dock" }),
      },
      {
        id: "view.commandPalette",
        label: t("cmd.view.commandPalette"),
        icon: Search,
        scope: "ui",
        global: true,
        enabled: OK,
        run: () => ui().setCommandOpen(!ui().commandOpen),
      },
      {
        id: "view.shortcuts",
        label: t("cmd.view.shortcuts"),
        icon: Keyboard,
        scope: "ui",
        enabled: OK,
        run: () =>
          showsShortcutHud(ui().tab)
            ? useSpatial.getState().toggleHud()
            : ui().setShortcutsOpen(true),
      },
      {
        id: "view.theme",
        label: t("cmd.view.theme"),
        icon: SunMoon,
        scope: "ui",
        toolbar: { group: "view", order: 0 },
        enabled: OK,
        run: () => ui().setTheme(ui().theme === "dark" ? "light" : "dark"),
      },
      ...spatialCommands({
        tab,
        split,
        placedSelection: selection.filter((id) => model().history.present.layout.footprints[id]),
      }),
    ];
    return list.map((c) => ({ ...c, keys: keymap[c.id] ?? [] }));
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
    errors,
    tab,
    split,
  ]);
}

export function findCommand(list: readonly CommandSpec[], id: CommandId): CommandSpec {
  const c = list.find((x) => x.id === id);
  if (!c) throw new Error(`command ${id} missing from catalog`);
  return c;
}
