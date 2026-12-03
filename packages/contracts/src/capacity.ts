import { z } from "zod";

/** Capacity is finite unless the model says `unbounded` explicitly. */
export const Capacity = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("finite"), value: z.number().int().min(1) }).strict(),
  z.object({ kind: z.literal("unbounded") }).strict(),
]);
export type Capacity = z.infer<typeof Capacity>;

export const SlotCount = z.number().int().min(1).max(10_000);
