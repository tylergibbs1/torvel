import { useToast } from "@torvel/ui";
import { useEffect } from "react";
import type { StoreApi } from "zustand";
import type { XY } from "../../../data/types.ts";
import { t } from "../../../locales/t.ts";
import type { ModelState } from "../../../state/model-store.ts";
import { useUi } from "../../../state/ui-store.ts";
import { snap } from "../../movement/draw.ts";
import { type Drawing, finish, move, press, release, type SpaceStep, undoCorner } from "./draw.ts";
import { spaceRefId } from "./edit.ts";
import { hitSpace } from "./hit.ts";
import { useSpace } from "./space-store.ts";

/** Pick tolerance on the plan, screen pixels. */
const PICK_PX = 6;

/**
 * The plan's pointer handling for space markup: with a space tool, presses, drags and
 * double-clicks draw (each finished piece is one undo step); without one, a press on a drawn
 * aisle, wall or area of the shown level selects it. Each handler returns whether it took the
 * event.
 */
export function useSpaceDrawing(store: StoreApi<ModelState>, pxPerMetre: number) {
  const toast = useToast();
  const slop = PICK_PX / pxPerMetre;
  const drawing = (): Drawing => {
    const space = store.getState().history.present.space;
    const picked = useSpace.getState().level;
    return {
      space,
      level: space.levels.some((l) => l.id === picked) ? picked : null,
      areaName: (rule) => t(`space.areaName.${rule}`),
    };
  };
  const apply = (step: SpaceStep) => {
    const ui = useSpace.getState();
    ui.setDraft(step.draft);
    if (step.measured) ui.setMeasured(step.measured);
    const edit = step.edit;
    if (!edit) return;
    if (!edit.ok) {
      toast({ title: t(`space.problem.${edit.problem}`) });
      return;
    }
    store.getState().setSpace(edit.space, t(`cmd.space.draw.${ui.tool ?? "aisle"}`));
    if (edit.select) useUi.getState().select([spaceRefId(edit.select)]);
  };

  // Enter finishes a polyline, Backspace takes back a corner, Escape puts the tool down.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const ui = useSpace.getState();
      if (!ui.tool) return;
      if (e.key === "Escape") ui.setTool(null);
      else if (e.key === "Enter") apply(finish(ui.tool, ui.draft, drawing()));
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
      const ui = useSpace.getState();
      if (!ui.tool) return false;
      apply(press(ui.tool, ui.draft, pt(at, free), drawing()));
      return true;
    },
    move(at: XY, free: boolean): boolean {
      const ui = useSpace.getState();
      if (!ui.tool) return false;
      if (ui.draft.kind !== "none") ui.setDraft(move(ui.draft, pt(at, free)));
      return true;
    },
    up(): boolean {
      const ui = useSpace.getState();
      if (!ui.tool) return false;
      apply(release(ui.tool, ui.draft, drawing()));
      return true;
    },
    doubleClick(): boolean {
      const ui = useSpace.getState();
      if (!ui.tool) return false;
      apply(finish(ui.tool, ui.draft, drawing()));
      return true;
    },
    /** Selects the markup drawn under `at`; false when there is none. */
    select(at: XY, additive: boolean): boolean {
      const d = drawing();
      const ref = hitSpace(d.space, d.level, [at.x, at.y], slop);
      if (!ref) return false;
      const ui = useUi.getState();
      const id = spaceRefId(ref);
      ui.select(additive ? [...new Set([...ui.selection, id])] : [id]);
      return true;
    },
  };
}
