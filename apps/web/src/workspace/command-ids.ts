/**
 * Every workspace command id. One list for the keymap, the command palette and
 * the desktop menu, so a menu item can only name a command that exists.
 * Plain data with no DOM or React, so the desktop main process can import it.
 */
export const COMMAND_IDS = [
  "run.toggle",
  "run.step",
  "run.stop",
  "project.new",
  "project.sample.productionLine",
  "project.sample.warehouse",
  "project.sample.shiftChange",
  "project.sample.siteEntrance",
  "project.open",
  "project.openReadOnly",
  "project.openForEditing",
  "project.save",
  "project.saveAs",
  "edit.undo",
  "edit.redo",
  "edit.cut",
  "edit.copy",
  "edit.paste",
  "edit.duplicate",
  "edit.rename",
  "edit.delete",
  "edit.selectAll",
  "edit.deselect",
  "edit.insert",
  "data.newTable",
  "data.importTable",
  "edit.nudgeLeft",
  "edit.nudgeRight",
  "edit.nudgeUp",
  "edit.nudgeDown",
  "edit.rotateClockwise",
  "edit.rotateCounterclockwise",
  "view.process",
  "view.layout",
  "view.3d",
  "view.dynamics",
  "view.experiments",
  "view.results",
  "view.toggleProjects",
  "view.toggleDock",
  "view.togglePalette",
  "view.toggleProperties",
  "view.commandPalette",
  "view.shortcuts",
  "view.theme",
  "view.settings",
  "view.connectAgent",
  "view.split",
  "view.labels",
  "view.quality",
  "view.minimap",
  "view.zoomIn",
  "view.zoomOut",
  "view.zoomReset",
  "camera.topView",
  "camera.orbitLeft",
  "camera.orbitRight",
  "camera.fitScene",
  "camera.frameSelection",
  "camera.projection",
  "camera.followAgent",
  "view.timeline",
  "timeline.playPause",
  "timeline.playReverse",
  "timeline.pause",
  "timeline.playForward",
  "timeline.stepBack",
  "timeline.stepForward",
  "timeline.panBack",
  "timeline.panForward",
  "timeline.zoomIn",
  "timeline.zoomOut",
  "timeline.zoomFit",
  "timeline.toStart",
  "timeline.follow",
  "movement.draw.wall",
  "movement.draw.goal",
  "movement.draw.wait",
  "movement.draw.service",
  "movement.draw.exit",
  "movement.draw.walkers",
  "movement.draw.counter",
  "movement.draw.road",
  "movement.draw.signal",
  "movement.draw.vehicles",
  "movement.run",
  "movement.density",
  "space.draw.aisle",
  "space.draw.oneWay",
  "space.draw.lift",
  "space.draw.wall",
  "space.draw.noGo",
  "space.draw.speedLimit",
  "space.draw.service",
  "space.draw.parking",
  "space.draw.belt",
  "space.draw.zone",
  "space.draw.track",
  "space.draw.scale",
  "space.importPlan",
  "space.level.add",
] as const;
export type CommandId = (typeof COMMAND_IDS)[number];

/**
 * Where a command's keys work (UI-ARCHITECTURE §9). Workspace keys work anywhere; timeline keys
 * only while focus is in the run timeline or the run strip, where they win over a workspace
 * command on the same key (L plays forward there and toggles labels everywhere else).
 */
export type KeyScope = "workspace" | "timeline";
export type TimelineCommandId = Extract<CommandId, `timeline.${string}`>;

export type MovementCommandId = Extract<CommandId, `movement.${string}`>;
export type SpaceCommandId = Extract<CommandId, `space.${string}`>;

export const keyScopeOf = (id: CommandId): KeyScope =>
  id.startsWith("timeline.") ? "timeline" : "workspace";

export const isCommandId = (k: unknown): k is CommandId =>
  typeof k === "string" && (COMMAND_IDS as readonly string[]).includes(k);
