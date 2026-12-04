import {
  Box,
  Columns2,
  Crosshair,
  Focus,
  Gauge,
  type LucideIcon,
  Map as MapIcon,
  RotateCcw,
  RotateCw,
  ScanEye,
  SquareDashedMousePointer,
  Tags,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { t } from "../../locales/t.ts";
import { useViewLayout, visiblePanes } from "../../state/view-layout.ts";
import type { CommandId } from "../keymap.ts";
import { cameraCommands } from "./camera-bus.ts";
import { effectiveTier, useSpatial } from "./spatial-store.ts";

type Enabled = { ok: true } | { ok: false; reason: string };

export interface SpatialCommand {
  id: CommandId;
  label: string;
  icon: LucideIcon;
  scope: "ui";
  enabled: Enabled;
  checked?: boolean;
  run: () => void;
}

export interface SpatialContext {
  /** Active workspace tab. */
  tab: string;
  split: boolean;
  /** Selected ids that have a footprint on the floor. */
  placedSelection: readonly string[];
  /** The flowchart minimap is allowed to show. */
  minimap: boolean;
}

const OK: Enabled = { ok: true };

/**
 * Canvas commands for the shared command list (toolbar, ⌘K, shortcuts, dock buttons, context
 * menus). Camera, fit and zoom commands go out on the camera bus to whichever canvas is on screen.
 */
export function spatialCommands(ctx: SpatialContext): SpatialCommand[] {
  const panes = visiblePanes({ split: ctx.split, ratio: 0.5 }, ctx.tab);
  const anySpatial: Enabled =
    panes.plan || panes.scene ? OK : { ok: false, reason: t("spatial.needSpatial") };
  const scene: Enabled = panes.scene ? OK : { ok: false, reason: t("spatial.need3d") };
  const flow: Enabled = ctx.tab === "process" ? OK : { ok: false, reason: t("canvas.needFlow") };
  // Fit and zoom work on whichever canvas is on screen: the flowchart, the plan or the scene.
  const anyCanvas: Enabled = flow.ok ? OK : anySpatial;
  const zoomable: Enabled =
    flow.ok || panes.plan ? OK : { ok: false, reason: t("canvas.needZoomable") };
  const s = () => useSpatial.getState();
  const selection: Enabled = !anySpatial.ok
    ? anySpatial
    : ctx.placedSelection.length > 0
      ? OK
      : { ok: false, reason: t("edit.selectFirst") };
  return [
    {
      id: "camera.topView",
      label: t("cmd.camera.topView"),
      icon: ScanEye,
      scope: "ui",
      enabled: scene,
      run: () => cameraCommands.emit({ type: "top-view" }),
    },
    {
      id: "camera.orbitLeft",
      label: t("cmd.camera.orbitLeft"),
      icon: RotateCcw,
      scope: "ui",
      enabled: scene,
      run: () => cameraCommands.emit({ type: "orbit", direction: -1 }),
    },
    {
      id: "camera.orbitRight",
      label: t("cmd.camera.orbitRight"),
      icon: RotateCw,
      scope: "ui",
      enabled: scene,
      run: () => cameraCommands.emit({ type: "orbit", direction: 1 }),
    },
    {
      id: "camera.fitScene",
      label: t("cmd.camera.fitScene"),
      icon: Focus,
      scope: "ui",
      enabled: anyCanvas,
      run: () => cameraCommands.emit({ type: "fit-scene" }),
    },
    {
      id: "view.zoomIn",
      label: t("cmd.view.zoomIn"),
      icon: ZoomIn,
      scope: "ui",
      enabled: zoomable,
      run: () => cameraCommands.emit({ type: "zoom", direction: 1 }),
    },
    {
      id: "view.zoomOut",
      label: t("cmd.view.zoomOut"),
      icon: ZoomOut,
      scope: "ui",
      enabled: zoomable,
      run: () => cameraCommands.emit({ type: "zoom", direction: -1 }),
    },
    {
      id: "view.zoomReset",
      label: t("cmd.view.zoomReset"),
      icon: Focus,
      scope: "ui",
      enabled: flow,
      run: () => cameraCommands.emit({ type: "zoom-reset" }),
    },
    {
      id: "view.minimap",
      label: t("cmd.view.minimap"),
      icon: MapIcon,
      scope: "ui",
      enabled: flow,
      checked: ctx.minimap,
      run: () => s().toggleMinimap(),
    },
    {
      id: "camera.frameSelection",
      label: t("cmd.camera.frameSelection"),
      icon: SquareDashedMousePointer,
      scope: "ui",
      enabled: selection,
      run: () => cameraCommands.emit({ type: "frame-selection", ids: ctx.placedSelection }),
    },
    {
      id: "camera.projection",
      label: t("cmd.camera.projection"),
      icon: Box,
      scope: "ui",
      enabled: scene,
      run: () => s().toggleProjection(),
    },
    {
      id: "camera.followAgent",
      label: t("cmd.camera.followAgent"),
      icon: Crosshair,
      scope: "ui",
      enabled: scene,
      run: () => s().toggleFollowAgent(),
    },
    {
      id: "view.split",
      label: t("cmd.view.split"),
      icon: Columns2,
      scope: "ui",
      enabled: anySpatial,
      run: () => useViewLayout.getState().toggleSplit(),
    },
    {
      id: "view.labels",
      label: t("cmd.view.labels"),
      icon: Tags,
      scope: "ui",
      enabled: anySpatial,
      run: () => s().toggleLabels(),
    },
    {
      id: "view.quality",
      label: t("cmd.view.quality"),
      icon: Gauge,
      scope: "ui",
      enabled: scene,
      run: () => s().setQuality(effectiveTier(s()) === "high" ? "low" : "high"),
    },
  ];
}

/** In Layout and 3D, `?` toggles the compact shortcut card instead of the full dialog. */
export function showsShortcutHud(tab: string): boolean {
  return tab === "layout" || tab === "3d";
}
