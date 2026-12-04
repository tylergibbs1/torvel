import type { StoreApi } from "zustand";
import type { ModelDocument, XY } from "../../data/types.ts";
import { t } from "../../locales/t.ts";
import type { ModelState } from "../../state/model-store.ts";
import { useUi } from "../../state/ui-store.ts";
import { footprintBounds } from "../three/framing.ts";
import {
  type AlignLock,
  alignGuides,
  type Box,
  boundsOf,
  type Guide,
  NO_LOCK,
} from "./align-guides.ts";
import { listenForCancel } from "./gesture-keys.ts";
import { DRAG_THRESHOLD_PX } from "./interaction-state.ts";
import { ADORNMENT, asZoom, toCanvas } from "./screen-space.ts";
import { clampToFloor, type SnapStep, snapPoint } from "./snapping.ts";
import { type CanvasId, useSpatial } from "./spatial-store.ts";

/**
 * Where every dragged footprint goes for a pointer delta: the grabbed one snaps (unless
 * bypassed) and stays on the floor; the rest of the selection keeps its offset to it.
 */
export function movedPositions(
  doc: ModelDocument,
  grabbed: string,
  ids: readonly string[],
  delta: XY,
  snap: { step: SnapStep; bypass: boolean },
): Record<string, XY> {
  const g = doc.layout.footprints[grabbed];
  if (!g) return {};
  const floor = doc.layout;
  const target = clampToFloor(
    snapPoint({ at: { x: g.x + delta.x, y: g.y + delta.y }, ...snap }).at,
    g,
    floor,
  );
  const d = { x: target.x - g.x, y: target.y - g.y };
  const out: Record<string, XY> = {};
  for (const id of ids) {
    const fp = doc.layout.footprints[id];
    if (fp) out[id] = clampToFloor({ x: fp.x + d.x, y: fp.y + d.y }, fp, floor);
  }
  return out;
}

const footprintBox = (doc: ModelDocument, id: string, at?: XY): Box | null => {
  const fp = doc.layout.footprints[id];
  if (!fp) return null;
  const b = footprintBounds({ [id]: at ? { ...fp, ...at } : fp });
  return b ? { x: b.minX, y: b.minY, w: b.maxX - b.minX, h: b.maxY - b.minY } : null;
};

/**
 * Lines the moved footprints (as one group) up with the edges and centres of the others,
 * within `threshold` metres, then keeps each on the floor. Returns the guides to draw.
 */
function alignFootprints(
  doc: ModelDocument,
  positions: Readonly<Record<string, XY>>,
  threshold: number,
  held: AlignLock = NO_LOCK,
): { positions: Record<string, XY>; guides: readonly Guide[]; lock: AlignLock } {
  const ids = Object.keys(positions);
  const moving = boundsOf(ids.flatMap((id) => footprintBox(doc, id, positions[id]) ?? []));
  if (!moving) return { positions: { ...positions }, guides: [], lock: NO_LOCK };
  const others = Object.keys(doc.layout.footprints)
    .filter((id) => !(id in positions))
    .flatMap((id) => footprintBox(doc, id) ?? []);
  const { offset, guides, lock } = alignGuides(moving, others, threshold, held);
  const out: Record<string, XY> = {};
  for (const [id, at] of Object.entries(positions)) {
    const fp = doc.layout.footprints[id];
    if (fp) out[id] = clampToFloor({ x: at.x + offset.x, y: at.y + offset.y }, fp, doc.layout);
  }
  return { positions: out, guides, lock };
}

/**
 * A press on equipment in the plan or the scene: selects it, and if the pointer travels past
 * the drag threshold, moves it (and the rest of the selection). Live positions go to the
 * transient overrides; release commits them as one model edit (one undo step); Escape cancels.
 */
export function beginMove(opts: {
  canvas: CanvasId;
  store: StoreApi<ModelState>;
  id: string;
  client: XY;
  /** Floor point under the pointer at the press. */
  floor: XY;
  additive: boolean;
  /** Floor point under a client position, or null off the floor. */
  toFloor(clientX: number, clientY: number): XY | null;
  /** Screen px per floor metre, for alignment guides; absent where the scale varies (3D). */
  pxPerMetre?(): number;
  /** The alignment guides for the current drag position (empty when none or released). */
  onGuides?(guides: readonly Guide[]): void;
  onEnd?(): void;
}): void {
  const ui = useUi.getState();
  const spatial = () => useSpatial.getState();
  const doc = opts.store.getState().history.present;
  if (opts.additive) {
    ui.toggleSelected(opts.id);
    return;
  }
  const wasSelected = ui.selection.includes(opts.id);
  if (!wasSelected) ui.select([opts.id]);
  // Read-only: a press selects (to inspect), and nothing moves.
  if (opts.store.getState().access.kind === "view") return;
  const ids = (wasSelected ? ui.selection : [opts.id]).filter((x) => doc.layout.footprints[x]);
  spatial().dispatch(opts.canvas, { type: "press-object", id: opts.id, at: opts.floor });

  let moving = false;
  let lastDelta: XY = { x: 0, y: 0 };
  let lock: AlignLock = NO_LOCK;
  const update = () => {
    const s = spatial();
    const moved = movedPositions(doc, opts.id, ids, lastDelta, {
      step: s.snap,
      bypass: s.snapBypass,
    });
    const scale = opts.pxPerMetre?.();
    if (s.snapBypass || scale === undefined) {
      lock = NO_LOCK;
      spatial().setOverrides(moved);
      opts.onGuides?.([]);
      return;
    }
    const threshold = toCanvas(ADORNMENT.snapDistance, asZoom(scale));
    const aligned = alignFootprints(doc, moved, threshold, lock);
    lock = aligned.lock;
    spatial().setOverrides(aligned.positions);
    opts.onGuides?.(aligned.guides);
  };
  const unsubSnap = useSpatial.subscribe((s, prev) => {
    if (moving && (s.snap !== prev.snap || s.snapBypass !== prev.snapBypass)) update();
  });

  const onMove = (e: PointerEvent) => {
    if (!moving) {
      if (Math.hypot(e.clientX - opts.client.x, e.clientY - opts.client.y) < DRAG_THRESHOLD_PX)
        return;
      moving = true;
      spatial().dispatch(opts.canvas, { type: "drag", at: opts.floor, ids });
    }
    const f = opts.toFloor(e.clientX, e.clientY);
    if (!f) return;
    lastDelta = { x: f.x - opts.floor.x, y: f.y - opts.floor.y };
    update();
  };
  const finish = (commit: boolean) => {
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    stopCancel();
    unsubSnap();
    const overrides = spatial().overrides;
    if (commit && moving && Object.keys(overrides).length > 0) {
      const name = doc.blocks[opts.id]?.name ?? opts.id;
      opts.store.getState().moveFootprints(overrides, `${name}: ${t("props.position")}`);
    } else if (commit && !moving && wasSelected && ui.selection.length > 1) {
      useUi.getState().select([opts.id]);
    }
    spatial().clearOverrides();
    opts.onGuides?.([]);
    spatial().dispatch(opts.canvas, { type: commit ? "release" : "cancel" });
    opts.onEnd?.();
  };
  const onUp = () => finish(true);
  const stopCancel = listenForCancel(() => finish(false));
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
}
