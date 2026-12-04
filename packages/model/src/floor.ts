import type { Placement, Point } from "@torvel/contracts";

export interface FloorBox {
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
}

/** A placement's floor box; quarter turns swap width and depth, as the editor draws them. */
export function floorBox(p: Placement): FloorBox {
  const turned = Math.abs(Math.round(p.rotation / 90)) % 2 === 1;
  const hw = (turned ? p.size.depth : p.size.width) / 2;
  const hd = (turned ? p.size.width : p.size.depth) / 2;
  return { minX: p.x - hw, maxX: p.x + hw, minY: p.y - hd, maxY: p.y + hd };
}

export function inBox(b: FloorBox, q: Point): boolean {
  return q.x >= b.minX && q.x <= b.maxX && q.y >= b.minY && q.y <= b.maxY;
}
