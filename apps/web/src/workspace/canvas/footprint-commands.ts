import type { IconName } from "@torvel/ui";
import type { StoreApi } from "zustand";
import { t } from "../../locales/t.ts";
import type { ModelState } from "../../state/model-store.ts";
import { visiblePanes } from "../../state/view-layout.ts";
import type { CommandId } from "../keymap.ts";
import { isActive } from "./interaction-state.ts";
import { type NudgeDirection, nudgedPositions, rotatedFootprints } from "./layout-edits.ts";
import { useSpatial } from "./spatial-store.ts";

type Enabled = { ok: true } | { ok: false; reason: string };

export interface FootprintCommand {
  id: CommandId;
  label: string;
  icon: IconName;
  scope: "write";
  enabled: Enabled;
  run: () => void;
}

export interface FootprintContext {
  tab: string;
  split: boolean;
  /** Selected ids that have a footprint on the floor. */
  placedSelection: readonly string[];
  store: StoreApi<ModelState>;
}

type NudgeId = Extract<CommandId, `edit.nudge${string}`>;

const NUDGES: readonly { id: NudgeId; direction: NudgeDirection; icon: IconName }[] = [
  { id: "edit.nudgeLeft", direction: "left", icon: "chevron-left" },
  { id: "edit.nudgeRight", direction: "right", icon: "chevron-right" },
  { id: "edit.nudgeUp", direction: "up", icon: "chevron-up" },
  { id: "edit.nudgeDown", direction: "down", icon: "chevron-down" },
];

/** No keyboard edit while a pointer gesture owns the selection on either spatial canvas. */
const gestureRunning = () => {
  const i = useSpatial.getState().interaction;
  return isActive(i.plan) || isActive(i.scene);
};

/**
 * Keyboard edits of equipment on the floor (Pascal editor's arrow nudge and quarter-turn keys,
 * MIT): the arrows move the selection by the snap step on the plan, R and Shift+R turn it a
 * quarter. Each press is one undo step, through the same model edits as a drag.
 */
export function footprintCommands(ctx: FootprintContext): FootprintCommand[] {
  const panes = visiblePanes({ split: ctx.split, ratio: 0.5 }, ctx.tab);
  const selected: Enabled =
    ctx.placedSelection.length > 0 ? { ok: true } : { ok: false, reason: t("edit.selectFirst") };
  const onPlan: Enabled = panes.plan ? selected : { ok: false, reason: t("spatial.needPlan") };
  const onFloor: Enabled =
    panes.plan || panes.scene ? selected : { ok: false, reason: t("spatial.needSpatial") };
  const ids = ctx.placedSelection;
  const store = ctx.store.getState;
  const named = () => {
    const doc = store().history.present;
    return ids.length === 1
      ? (doc.blocks[ids[0] ?? ""]?.name ?? "")
      : t("layout.objects", { count: ids.length });
  };
  const nudge = (direction: NudgeDirection) => () => {
    if (gestureRunning()) return;
    const layout = store().history.present.layout;
    const moves = nudgedPositions(layout, ids, direction, useSpatial.getState().snap);
    store().moveFootprints(moves, `${named()}: ${t("props.position")}`);
  };
  const turn = (by: 1 | -1) => () => {
    if (gestureRunning()) return;
    const layout = store().history.present.layout;
    store().setFootprints(
      rotatedFootprints(layout, ids, by),
      t("layout.rotated", { name: named() }),
    );
  };
  return [
    ...NUDGES.map((n) => ({
      id: n.id,
      label: t(`cmd.${n.id}`),
      icon: n.icon,
      scope: "write" as const,
      enabled: onPlan,
      run: nudge(n.direction),
    })),
    {
      id: "edit.rotateClockwise",
      label: t("cmd.edit.rotateClockwise"),
      icon: "rotate-cw",
      scope: "write",
      enabled: onFloor,
      run: turn(1),
    },
    {
      id: "edit.rotateCounterclockwise",
      label: t("cmd.edit.rotateCounterclockwise"),
      icon: "rotate-ccw",
      scope: "write",
      enabled: onFloor,
      run: turn(-1),
    },
  ];
}
