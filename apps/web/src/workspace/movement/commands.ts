import { source } from "../../data/source.ts";
import type { ModelDocument } from "../../data/types.ts";
import { t } from "../../locales/t.ts";
import type { WorkspaceTab } from "../../state/ui-store.ts";
import { useUi } from "../../state/ui-store.ts";
import type { MovementCommandId } from "../command-ids.ts";
import type { CommandSpec, Enabled } from "../commands.tsx";
import { useMovement } from "./movement-store.ts";
import { runMovement } from "./run.ts";
import { DRAW_TOOLS, TOOL } from "./tools.ts";

const OK: Enabled = { ok: true };

/**
 * Drawing tools (one command each, so the palette and keys reach them), running the drawn
 * movement for playback and the density layer. Drawing happens on Layout: picking a tool
 * elsewhere opens it.
 */
export function movementCommands(state: {
  doc: () => ModelDocument;
  tab: WorkspaceTab;
  tool: string | null;
  /** The document draws pedestrians or roads. */
  drawn: boolean;
  running: boolean;
  density: boolean;
  hasRun: boolean;
}): (Omit<CommandSpec, "keys"> & { id: MovementCommandId })[] {
  return [
    ...DRAW_TOOLS.map((tool) => ({
      id: `movement.draw.${tool}` as const,
      label: t(`cmd.movement.draw.${tool}`),
      icon: TOOL[tool].icon,
      scope: "edit" as const,
      enabled: OK,
      checked: state.tool === tool,
      run: () => {
        const ui = useMovement.getState();
        if (state.tab !== "layout") useUi.getState().setTab("layout");
        ui.setTool(ui.tool === tool ? null : tool);
      },
    })),
    {
      id: "movement.run",
      label: t("cmd.movement.run"),
      icon: "play",
      scope: "run",
      enabled: state.running
        ? { ok: false, reason: t("movement.runningReason") }
        : state.drawn
          ? OK
          : { ok: false, reason: t("movement.nothingDrawn") },
      run: () => void runMovement(source, state.doc()),
    },
    {
      id: "movement.density",
      label: t("cmd.movement.density"),
      icon: "move-density",
      scope: "ui",
      enabled: state.hasRun ? OK : { ok: false, reason: t("movement.densityNeedsRun") },
      checked: state.density,
      run: () => useMovement.getState().toggleDensity(),
    },
  ];
}
