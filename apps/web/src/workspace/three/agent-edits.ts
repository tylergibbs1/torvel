import type { Footprint, ModelDocument } from "../../data/types.ts";

/**
 * What a remote revision changed on the floor, so the scene can animate it in: new equipment
 * drops into place, moved equipment glides from where it was. Pure; the caller decides when a
 * document change counts as remote (an adopted revision, not a local edit).
 */
export type FloorChange =
  | { readonly kind: "added"; readonly id: string }
  | { readonly kind: "moved"; readonly id: string; readonly from: Footprint };

const EPS = 1e-3;

export function floorChanges(before: ModelDocument, after: ModelDocument): FloorChange[] {
  const out: FloorChange[] = [];
  for (const id of after.order) {
    const now = after.layout.footprints[id];
    if (!now) continue;
    const was = before.layout.footprints[id];
    if (!was || !before.blocks[id]) out.push({ kind: "added", id });
    else if (
      Math.abs(was.x - now.x) > EPS ||
      Math.abs(was.y - now.y) > EPS ||
      was.rotation !== now.rotation
    )
      out.push({ kind: "moved", id, from: was });
  }
  return out;
}

export const DROP_MS = 520;
export const GLOW_MS = 1600;
export const DROP_HEIGHT = 3;

/** Ease-out cubic with no overshoot (springs with no bounce, DESIGN.md motion). */
export const easeOut = (k: number) => 1 - (1 - Math.min(1, Math.max(0, k))) ** 3;

/**
 * Animation pose at `elapsed` ms: progress along the glide (0→1), the drop height above the
 * floor, and the glow strength (1→0 over GLOW_MS). Done when the glow has faded.
 */
export function editPose(change: FloorChange, elapsed: number) {
  const k = easeOut(elapsed / DROP_MS);
  return {
    progress: k,
    lift: change.kind === "added" ? (1 - k) * DROP_HEIGHT : 0,
    glow: Math.max(0, 1 - elapsed / GLOW_MS),
    done: elapsed >= GLOW_MS,
  };
}
