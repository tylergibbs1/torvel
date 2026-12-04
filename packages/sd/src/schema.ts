import { z } from "zod";

/** A variable name: a letter, then letters, digits or `_`. Compared case-insensitively. */
const SdName = z
  .string()
  .regex(/^[A-Za-z][A-Za-z0-9_]*$/, "a name starts with a letter; then letters, digits or _");

/** An equation in XMILE syntax, or a plain number. */
const Equation = z.union([z.number().finite(), z.string().min(1)]);

const Units = z.string().min(1).describe('Units, e.g. "people", "people/day", "1/day".');
const Doc = z.string();

const tableShape = {
  /** Points of a piecewise-linear table, strictly increasing in x. */
  points: z.array(z.array(z.number().finite()).length(2).describe("[x, y]")).min(2),
  /** Extend the end segments past the table; otherwise the end values hold (clamp). */
  extrapolate: z.boolean().default(false),
};
const increasing = (t: { points: readonly (readonly number[])[] }) =>
  t.points.every(
    (p, i) => i === 0 || (p[0] as number) > ((t.points[i - 1] as number[])[0] as number),
  );
const increasingError = {
  message: "lookup x values must be strictly increasing",
  path: ["points"],
};

export const LookupTable = z.object(tableShape).strict().refine(increasing, increasingError);
export type LookupTable = z.infer<typeof LookupTable>;

const Stock = z
  .object({
    name: SdName,
    initial: Equation,
    inflows: z.array(SdName).default([]),
    outflows: z.array(SdName).default([]),
    units: Units.optional(),
    doc: Doc.optional(),
  })
  .strict();

const Flow = z
  .object({ name: SdName, equation: Equation, units: Units.optional(), doc: Doc.optional() })
  .strict();

const Aux = z
  .object({
    name: SdName,
    /** With `lookup`, the table's input. */
    equation: Equation,
    lookup: LookupTable.optional(),
    units: Units.optional(),
    doc: Doc.optional(),
  })
  .strict();

const Parameter = z
  .object({
    name: SdName,
    value: z.number().finite(),
    units: Units.optional(),
    doc: Doc.optional(),
  })
  .strict();

/** A named table called like a function: `effect(x)`. */
const Lookup = z
  .object({ name: SdName, ...tableShape, units: Units.optional() })
  .strict()
  .refine(increasing, increasingError);

export const SdMethod = z.enum(["euler", "rk4"]);
export type SdMethod = z.infer<typeof SdMethod>;

/** A system dynamics model (Sterman, Business Dynamics, 2000, ch. 6–7: stocks and flows). */
export const SdModel = z
  .object({
    name: z.string().min(1).default("model"),
    time: z
      .object({
        start: z.number().finite().default(0),
        stop: z.number().finite(),
        dt: z.number().finite().positive(),
        units: z.string().min(1).default("day"),
      })
      .strict()
      .refine((t) => t.stop > t.start, { message: "stop must be after start", path: ["stop"] }),
    method: SdMethod.default("euler"),
    stocks: z.array(Stock).default([]),
    flows: z.array(Flow).default([]),
    auxes: z.array(Aux).default([]),
    parameters: z.array(Parameter).default([]),
    lookups: z.array(Lookup).default([]),
  })
  .strict();
export type SdModel = z.infer<typeof SdModel>;
export type SdModelInput = z.input<typeof SdModel>;

const SdIssueCode = z.enum([
  "syntax",
  "duplicate_name",
  "reserved_name",
  "unknown_name",
  "unknown_function",
  "arity",
  "not_constant",
  "not_a_flow",
  "flow_twice",
  "algebraic_loop",
  "initial_loop",
  "units",
  "time",
  "non_finite",
  "xmile",
  "schema",
]);

export const SdIssue = z
  .object({
    code: SdIssueCode,
    /** Where: `stocks.Population.inflows`, `flows.births.equation`, `time.dt`. */
    path: z.string(),
    message: z.string(),
  })
  .strict();
export type SdIssue = z.infer<typeof SdIssue>;
