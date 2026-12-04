import { z } from "zod";
import { SpacePoint, type Underlay } from "./space.ts";

type Point = z.infer<typeof SpacePoint>;

/** Distance between two points; sqrt is exactly rounded on every runtime, Math.hypot is not. */
export const spanOf = (a: Point, b: Point) =>
  Math.sqrt((b.x - a.x) * (b.x - a.x) + (b.y - a.y) * (b.y - a.y));

/**
 * Two points on a drawn underlay and the true distance between them. The points are floor
 * metres as the underlay is drawn now (where the user clicked); they must differ.
 */
export const UnderlayScale = z
  .object({
    from: SpacePoint,
    to: SpacePoint,
    /** The real distance between the two points, metres. */
    metres: z.number().finite().positive().max(100_000),
  })
  .strict()
  .refine((s) => spanOf(s.from, s.to) >= 1e-6, {
    message: "Pick two different points on the plan",
    path: ["to"],
  });
export type UnderlayScale = z.infer<typeof UnderlayScale>;

/**
 * The underlay rescaled so the two points lie `metres` apart. The first point stays where it
 * is on the floor, so the plan grows or shrinks about it.
 */
export function scaleUnderlay(u: Underlay, s: UnderlayScale): Underlay {
  const drawn = spanOf(s.from, s.to);
  const metresPerUnit = (u.metresPerUnit * s.metres) / drawn;
  // The first point in image units, which must land on the same floor point afterwards.
  const ix = (s.from.x - u.x) / u.metresPerUnit;
  const iy = (s.from.y - u.y) / u.metresPerUnit;
  return {
    ...u,
    metresPerUnit,
    x: s.from.x - ix * metresPerUnit,
    y: s.from.y - iy * metresPerUnit,
  };
}
