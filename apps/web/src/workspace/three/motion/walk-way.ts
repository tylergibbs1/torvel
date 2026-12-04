import type { XY } from "../../../data/types.ts";

/** A walk's way across the floor, with the distance walked at each corner. */
export interface Way {
  readonly points: readonly XY[];
  readonly at: readonly number[];
}

export function wayOf(points: readonly XY[]): Way {
  const at = [0];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1] as XY;
    const b = points[i] as XY;
    at.push((at[i - 1] as number) + Math.sqrt((b.x - a.x) ** 2 + (b.y - a.y) ** 2));
  }
  return { points, at };
}

/** The point `share` (0..1) of the way along. */
export function along(way: Way, share: number): XY {
  const total = way.at[way.at.length - 1] ?? 0;
  const d = share * total;
  for (let i = 1; i < way.points.length; i++) {
    if ((way.at[i] as number) < d && i < way.points.length - 1) continue;
    const a = way.points[i - 1] as XY;
    const b = way.points[i] as XY;
    const leg = (way.at[i] as number) - (way.at[i - 1] as number);
    const f = leg > 0 ? (d - (way.at[i - 1] as number)) / leg : 1;
    return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
  }
  return way.points[0] ?? { x: 0, y: 0 };
}
