import { useToast } from "@torvel/ui";
import { useEffect } from "react";
import type { StoreApi } from "zustand";
import { railYards } from "../../../data/rail.ts";
import type { XY } from "../../../data/types.ts";
import { t } from "../../../locales/t.ts";
import type { ModelState } from "../../../state/model-store.ts";
import { useUi } from "../../../state/ui-store.ts";
import { snap } from "../../movement/draw.ts";
import { drawTrack } from "../../rail/draw-track.ts";
import { hitRail, railRefId } from "../../rail/geometry.ts";
import { drawBelt, snapToBeltEnd } from "./belt-draw.ts";
import { type Drawing, finish, move, press, release, type SpaceStep, undoCorner } from "./draw.ts";
import { spaceRefId } from "./edit.ts";
import { hitBelt, hitSpace } from "./hit.ts";
import { useSpace } from "./space-store.ts";

/** Pick tolerance on the plan, screen pixels. */
const PICK_PX = 6;
/** How close a belt corner snaps to another belt's end, screen pixels. */
const BELT_SNAP_PX = 12;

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
    if (step.belt) {
      const doc = store.getState().history.present;
      const drawn = drawBelt(doc, drawing().level, step.belt);
      if (!drawn.ok) {
        toast({ title: t(`space.problem.${drawn.problem}`) });
        return;
      }
      store.getState().replaceDocument(drawn.doc, t("cmd.space.draw.belt"));
      useUi.getState().select([drawn.id]);
      return;
    }
    if (step.track) {
      const doc = store.getState().history.present;
      const drawn = drawTrack(doc, step.track, BELT_SNAP_PX / pxPerMetre);
      if (!drawn.ok) {
        toast({ title: t(`space.problem.${drawn.problem}`) });
        return;
      }
      store.getState().replaceDocument(drawn.doc, t("cmd.space.draw.track"));
      useUi.getState().select([drawn.select]);
      return;
    }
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

  // A belt corner snaps to a belt end in reach (spurs and merges), a track corner to a rail
  // node (joining the yard there), else to the grid.
  const pt = (at: XY, free: boolean): [number, number] => {
    const tool = useSpace.getState().tool;
    if (tool === "track") {
      const reach = BELT_SNAP_PX / pxPerMetre;
      for (const yard of railYards(store.getState().history.present))
        for (const n of yard.nodes)
          if (Math.hypot(n.x - at.x, n.y - at.y) <= reach) return [n.x, n.y];
    }
    if (tool === "belt") {
      const d = drawing();
      const end = snapToBeltEnd(d.space, d.level, [at.x, at.y], BELT_SNAP_PX / pxPerMetre);
      if (end) return [end.at[0], end.at[1]];
    }
    return snap([at.x, at.y], free);
  };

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
      // Before its first corner, a belt still follows the pointer, so a belt end under it shows
      // that the belt will start there.
      else if (ui.tool === "belt")
        ui.setDraft({ kind: "polyline", points: [], cursor: pt(at, free) });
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
    /**
     * Selects the rail switch or track, the belt (its conveyor) or the markup drawn under `at`;
     * false when there is none.
     */
    select(at: XY, additive: boolean): boolean {
      const d = drawing();
      const ref = hitSpace(d.space, d.level, [at.x, at.y], slop);
      const rail = hitRail(railYards(store.getState().history.present), [at.x, at.y], slop);
      const id =
        (rail && railRefId(rail)) ??
        hitBelt(d.space, d.level, [at.x, at.y], slop) ??
        (ref && spaceRefId(ref));
      if (!id) return false;
      const ui = useUi.getState();
      ui.select(additive ? [...new Set([...ui.selection, id])] : [id]);
      return true;
    },
  };
}
