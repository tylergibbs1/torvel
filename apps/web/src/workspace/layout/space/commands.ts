import { type LevelId, setMarkup, Underlay } from "@torvel/contracts";
import type { StoreApi } from "zustand";
import { source } from "../../../data/source.ts";
import { t } from "../../../locales/t.ts";
import type { ModelState } from "../../../state/model-store.ts";
import type { WorkspaceTab } from "../../../state/ui-store.ts";
import { useUi } from "../../../state/ui-store.ts";
import type { SpaceCommandId } from "../../command-ids.ts";
import type { CommandSpec, Enabled } from "../../commands.tsx";
import { addLevel } from "./edit.ts";
import { pickFile } from "./pick-file.ts";
import { SPACE_TOOL, SPACE_TOOLS, useSpace } from "./space-store.ts";

const OK: Enabled = { ok: true };
/** A new plan's scale before it is measured: 20 pixels or points to the metre. */
const NEW_PLAN_SCALE = 0.05;

/**
 * Space markup tools (one command each, so the palette and keys reach them), adding a level
 * and importing a floor plan under the level shown. Drawing happens on Layout: picking a tool
 * elsewhere opens it.
 */
export function spaceCommands(state: {
  store: StoreApi<ModelState>;
  tab: WorkspaceTab;
  tool: string | null;
  level: LevelId | null;
  /** The level shown has a floor plan to scale. */
  hasPlan: boolean;
  toast: (message: { title: string; description?: string }) => void;
}): (Omit<CommandSpec, "keys"> & { id: SpaceCommandId })[] {
  const doc = () => state.store.getState().history.present;
  const hasPlan = state.hasPlan;
  const toLayout = () => {
    if (state.tab !== "layout") useUi.getState().setTab("layout");
  };
  return [
    ...SPACE_TOOLS.map((tool) => ({
      id: `space.draw.${tool}` as const,
      label: t(`cmd.space.draw.${tool}`),
      icon: SPACE_TOOL[tool].icon,
      scope: "edit" as const,
      enabled:
        tool !== "scale" || hasPlan ? OK : { ok: false as const, reason: t("space.planNeedsPlan") },
      checked: state.tool === tool,
      run: () => {
        const ui = useSpace.getState();
        toLayout();
        ui.setTool(ui.tool === tool ? null : tool);
      },
    })),
    {
      id: "space.level.add",
      label: t("cmd.space.level.add"),
      icon: "layers",
      scope: "edit",
      enabled: OK,
      run: () => {
        const added = addLevel(doc().space, (n) => t("space.levelName", { n }));
        state.store.getState().setSpace(added.space, t("cmd.space.level.add"));
        toLayout();
        useSpace.getState().setLevel(added.level.id);
      },
    },
    {
      id: "space.importPlan",
      label: t("cmd.space.importPlan"),
      icon: "floor-plan",
      scope: "edit",
      enabled: source.floorPlans ? OK : { ok: false, reason: t("space.planNeedsServer") },
      run: () => void importPlan(state),
    },
  ];
}

async function importPlan(state: Parameters<typeof spaceCommands>[0]): Promise<void> {
  const plans = source.floorPlans;
  const file = await pickFile("image/png,image/jpeg,image/webp,application/pdf");
  if (!plans || !file) return;
  const level = state.level;
  try {
    const asset = await plans.store(level, file.name, file.base64);
    const underlay = Underlay.parse({
      ...(level === null ? {} : { level }),
      asset,
      ...(asset.toLowerCase().endsWith(".pdf") ? { page: 1 } : {}),
      x: 0,
      y: 0,
      metresPerUnit: NEW_PLAN_SCALE,
    });
    const s = state.store.getState();
    s.setSpace(
      setMarkup(s.history.present.space, { kind: "underlay", underlay }),
      t("cmd.space.importPlan"),
    );
  } catch (err) {
    state.toast({
      title: t("space.planFailed", { detail: err instanceof Error ? err.message : String(err) }),
    });
  }
}
