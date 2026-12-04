import { useToast } from "@torvel/ui";
import { useEffect } from "react";
import type { StoreApi } from "zustand";
import type { XY } from "../../data/types.ts";
import { t } from "../../locales/t.ts";
import type { ModelState } from "../../state/model-store.ts";
import { useUi } from "../../state/ui-store.ts";
import { finish, move, press, release, type Step, snap, undoCorner } from "./draw.ts";
import { type EditProblem, refId } from "./edit.ts";
import { hitMovement } from "./hit.ts";
import { useMovement } from "./movement-store.ts";

/** Pick tolerance on the plan, screen pixels. */
const PICK_PX = 6;

export function problemText(p: EditProblem): string {
  return p.kind === "invalid"
    ? t("movement.problem.invalid", { detail: p.detail })
    : t(`movement.problem.${p.kind}`);
}

/**
 * The plan's pointer handling for movement: with a drawing tool, presses, drags and
 * double-clicks draw (each finished shape is one undo step); without one, a press on a drawn
 * wall, area or road selects it. Each handler returns whether it took the event.
 */
export function useDrawing(store: StoreApi<ModelState>, pxPerMetre: number) {
  const toast = useToast();
  const slop = PICK_PX / pxPerMetre;
  const movement = () => store.getState().history.present.movement;

  const apply = (step: Step) => {
    const ui = useMovement.getState();
    ui.setDraft(step.draft);
    const edit = step.edit;
    if (!edit) return;
    if (!edit.ok) {
      toast({ title: problemText(edit.problem) });
      return;
    }
    store.getState().setMovement(edit.movement, t(`cmd.movement.draw.${ui.tool ?? "wall"}`));
    if (step.select) useUi.getState().select([refId(step.select)]);
  };

  // Enter finishes a polyline, Backspace takes back a corner, Escape puts the tool down.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const ui = useMovement.getState();
      if (!ui.tool) return;
      if (e.key === "Escape") ui.setTool(null);
      else if (e.key === "Enter") apply(finish(ui.tool, ui.draft, movement()));
      else if (e.key === "Backspace" && ui.draft.kind === "polyline") {
        e.preventDefault();
        ui.setDraft(undoCorner(ui.draft));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const pt = (at: XY, free: boolean) => snap([at.x, at.y], free);

  return {
    down(at: XY, free: boolean): boolean {
      const ui = useMovement.getState();
      if (!ui.tool) return false;
      apply(press(ui.tool, ui.draft, pt(at, free), movement(), slop));
      return true;
    },
    move(at: XY, free: boolean): boolean {
      const ui = useMovement.getState();
      if (!ui.tool) return false;
      if (ui.draft.kind !== "none") ui.setDraft(move(ui.draft, pt(at, free)));
      return true;
    },
    up(): boolean {
      const ui = useMovement.getState();
      if (!ui.tool) return false;
      apply(release(ui.tool, ui.draft, movement()));
      return true;
    },
    doubleClick(): boolean {
      const ui = useMovement.getState();
      if (!ui.tool) return false;
      apply(finish(ui.tool, ui.draft, movement()));
      return true;
    },
    /** Selects what is drawn under `at`; false when nothing is. */
    select(at: XY, additive: boolean): boolean {
      const ref = hitMovement(movement(), [at.x, at.y], slop);
      if (!ref) return false;
      const ui = useUi.getState();
      const id = refId(ref);
      ui.select(additive ? [...new Set([...ui.selection, id])] : [id]);
      return true;
    },
  };
}
