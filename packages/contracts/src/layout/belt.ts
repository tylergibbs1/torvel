import { z } from "zod";
import { ObjectId } from "../ids.ts";

// Conveyor belts drawn on the floor (docs/simulation-semantics.md, "Conveyors"). A belt is a
// start, a heading and pieces laid one after another: straights and curves of a radius and an
// angle, the way belt sections are specified. Its length needs no trigonometry, so a drawn
// length that reaches the model hash is the same on every runtime.

const metres = z.number().finite().positive().max(100_000);
const coordinate = z.number().finite().min(-100_000).max(100_000);
/** A level id as in `layout.levels`; the layout check resolves it. */
const LevelRef = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/);

const BeltPiece = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("straight"), length: metres }).strict(),
  z
    .object({
      kind: z.literal("curve"),
      /** Centre-line radius, metres. */
      radius: metres,
      /** Degrees turned; positive turns the way headings increase (from +x toward +y). */
      angle: z
        .number()
        .finite()
        .min(-360)
        .max(360)
        .refine((a) => a !== 0, "A curve turns by a non-zero angle"),
    })
    .strict(),
]);

/** The belt drawn for the conveyor `id`. */
export const Belt = z
  .object({
    id: ObjectId,
    level: LevelRef.optional(),
    start: z.object({ x: coordinate, y: coordinate }).strict(),
    /** Direction of the first piece, degrees from +x toward +y (plan coordinates). */
    heading: z.number().finite().min(-360).max(360).default(0),
    /** Belt width, metres; drawing only. */
    width: z.number().finite().positive().max(10).default(0.6),
    pieces: z.array(BeltPiece).min(1).max(256),
  })
  .strict();
export type Belt = z.infer<typeof Belt>;

/** Metres along the belt's centre line: straights plus radius times angle (in radians). */
export function beltLength(belt: Pick<Belt, "pieces">): number {
  let total = 0;
  for (const p of belt.pieces)
    total += p.kind === "straight" ? p.length : (p.radius * Math.abs(p.angle) * Math.PI) / 180;
  return total;
}
