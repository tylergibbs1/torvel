/**
 * Every workspace command id. One list for the keymap, the command palette and
 * the desktop menu, so a menu item can only name a command that exists.
 * Plain data with no DOM or React, so the desktop main process can import it.
 */
export const COMMAND_IDS = [
  "run.toggle",
  "run.step",
  "run.stop",
  "project.save",
  "edit.undo",
  "edit.redo",
  "edit.duplicate",
  "edit.rename",
  "edit.delete",
  "edit.selectAll",
  "edit.deselect",
  "view.process",
  "view.layout",
  "view.3d",
  "view.experiments",
  "view.results",
  "view.toggleProjects",
  "view.toggleDock",
  "view.commandPalette",
  "view.shortcuts",
  "view.theme",
  "view.split",
  "view.labels",
  "view.quality",
  "camera.topView",
  "camera.orbitLeft",
  "camera.orbitRight",
  "camera.fitScene",
  "camera.frameSelection",
  "camera.projection",
  "camera.followAgent",
] as const;
export type CommandId = (typeof COMMAND_IDS)[number];

export const isCommandId = (k: unknown): k is CommandId =>
  typeof k === "string" && (COMMAND_IDS as readonly string[]).includes(k);
