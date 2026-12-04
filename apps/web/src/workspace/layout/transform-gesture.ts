import type { StoreApi } from "zustand";
import type { Footprint, XY } from "../../data/types.ts";
import { t } from "../../locales/t.ts";
import type { ModelState } from "../../state/model-store.ts";
import { listenForCancel } from "../canvas/gesture-keys.ts";
import { useSpatial } from "../canvas/spatial-store.ts";
import { cornerAt, type ResizeHandle, resizeFootprint, rotateFootprint } from "./handles.ts";

export type TransformGrip =
  | { readonly kind: "resize"; readonly handle: ResizeHandle }
  | {
      readonly kind: "rotate";
    };

const same = (a: Footprint, b: Footprint) =>
  a.x === b.x && a.y === b.y && a.w === b.w && a.d === b.d && a.rotation === b.rotation;

/**
 * A press on a footprint's resize handle or rotation knob. The live footprint goes to `onLive`
 * on every pointer move (draw-only); release commits it as one model edit (one undo step);
 * Escape puts it back. Resizing snaps sizes to the grid step and rotating snaps to quarter
 * turns; the gesture keys (canvas/gesture-keys.ts) apply to both: Alt frees, Shift cycles the step.
 */
export function beginTransform(opts: {
  store: StoreApi<ModelState>;
  id: string;
  grip: TransformGrip;
  /** Floor point under the pointer at the press. */
  floor: XY;
  toFloor(clientX: number, clientY: number): XY;
  onLive(fp: Footprint | null): void;
}): void {
  const doc = opts.store.getState().history.present;
  const start = doc.layout.footprints[opts.id];
  if (!start) return;
  const spatial = () => useSpatial.getState();
  spatial().dispatch("plan", {
    type: "transform-start",
    id: opts.id,
    mode: opts.grip.kind,
  });
  let live = start;
  let last = opts.floor;
  let altHeld = false;
  const update = () => {
    const s = spatial();
    if (opts.grip.kind === "rotate") live = rotateFootprint(start, last, s.snapBypass || altHeld);
    else {
      // Move the grabbed handle by the pointer's travel, so it does not jump to the pointer.
      const from = cornerAt(start, opts.grip.handle);
      const to = { x: from.x + last.x - opts.floor.x, y: from.y + last.y - opts.floor.y };
      live = resizeFootprint(start, opts.grip.handle, to, { step: s.snap, bypass: s.snapBypass });
    }
    opts.onLive(live);
  };
  const unsubSnap = useSpatial.subscribe((s, prev) => {
    if (s.snap !== prev.snap || s.snapBypass !== prev.snapBypass) update();
  });
  const onMove = (e: PointerEvent) => {
    last = opts.toFloor(e.clientX, e.clientY);
    altHeld = e.altKey;
    update();
  };
  const finish = (commit: boolean) => {
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    stopCancel();
    unsubSnap();
    if (commit && !same(live, start)) {
      const name = doc.blocks[opts.id]?.name ?? opts.id;
      const label =
        opts.grip.kind === "rotate" ? t("layout.rotated", { name }) : t("layout.resized", { name });
      opts.store.getState().setFootprint(opts.id, live, label);
    }
    opts.onLive(null);
    spatial().dispatch("plan", { type: commit ? "release" : "cancel" });
  };
  const onUp = () => finish(true);
  const stopCancel = listenForCancel(() => finish(false));
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
}
