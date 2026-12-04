import { z } from "zod";

/** What a number field may hold, read from its schema so forms cannot drift from the contract. */
export interface NumberBounds {
  readonly integer: boolean;
  /** Inclusive lower bound, or null. */
  readonly min: number | null;
  /** Exclusive lower bound (`positive()`), or null. */
  readonly above: number | null;
  readonly max: number | null;
}

export function numberBounds(schema: z.ZodType<number>): NumberBounds {
  const json = z.toJSONSchema(schema, { io: "input" }) as {
    type?: string;
    minimum?: number;
    exclusiveMinimum?: number;
    maximum?: number;
  };
  const max = json.maximum ?? null;
  return {
    integer: json.type === "integer",
    min: json.minimum ?? null,
    above: json.exclusiveMinimum ?? null,
    max: max === null || max >= Number.MAX_SAFE_INTEGER ? null : max,
  };
}
