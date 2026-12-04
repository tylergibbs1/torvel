import { TorvelError } from "@torvel/contracts";
import {
  compileSd,
  exportXmile,
  importXmile,
  runSd,
  SdIssue,
  SdMethod,
  SdModel,
  type SdModelInput,
} from "@torvel/sd";
import { z } from "zod";
import { VERSION } from "../build-info.ts";
import { defineCommand } from "../command.ts";

/** A system dynamics model as Torvel JSON or as XMILE 1.0 text (the open standard). */
const SdSource = z.discriminatedUnion("format", [
  z.object({ format: z.literal("json"), model: SdModel }).strict(),
  z.object({ format: z.literal("xmile"), text: z.string().min(1).max(4_000_000) }).strict(),
]);
type SdSource = z.output<typeof SdSource>;

type Loaded =
  | { readonly ok: true; readonly model: SdModel; readonly warnings: readonly string[] }
  | { readonly ok: false; readonly issues: readonly SdIssue[] };

function load(source: SdSource): Loaded {
  if (source.format === "json") return { ok: true, model: source.model, warnings: [] };
  return importXmile(source.text);
}

function refuse(issues: readonly SdIssue[]): never {
  const shown = issues.slice(0, 10).map((i) => `${i.path}: ${i.message}`);
  const more = issues.length > 10 ? `; and ${issues.length - 10} more (sd.validate lists all)` : "";
  throw new TorvelError(
    "validation_failed",
    `The model has ${issues.length} problem(s): ${shown.join("; ")}${more}`,
  );
}

const SIR: SdModelInput = {
  name: "Outbreak",
  time: { start: 0, stop: 120, dt: 0.25, units: "day" },
  method: "rk4",
  stocks: [
    { name: "Susceptible", initial: "N - 1", outflows: ["infection"], units: "people" },
    {
      name: "Infected",
      initial: 1,
      inflows: ["infection"],
      outflows: ["recovery"],
      units: "people",
    },
    { name: "Recovered", initial: 0, inflows: ["recovery"], units: "people" },
  ],
  flows: [
    {
      name: "infection",
      equation: "contact_rate * Susceptible * Infected / N",
      units: "people/day",
    },
    { name: "recovery", equation: "Infected / duration", units: "people/day" },
  ],
  parameters: [
    { name: "N", value: 1000, units: "people" },
    { name: "contact_rate", value: 0.3, units: "1/day" },
    { name: "duration", value: 10, units: "day" },
  ],
};

const Counts = z
  .object({
    stocks: z.number().int(),
    flows: z.number().int(),
    auxes: z.number().int(),
    parameters: z.number().int(),
    lookups: z.number().int(),
  })
  .strict();

export const sdValidate = defineCommand({
  name: "sd.validate",
  title: "Check system dynamics model",
  use: "Use before sd.run to list every problem in a stock-and-flow model at once (names, loops, units, time step).",
  description:
    'Checks a system dynamics model given as JSON (format "json") or XMILE text (format "xmile"): equation syntax (XMILE expressions), unknown names, algebraic loops without a stock or delay, flows wired to stocks, units (each flow must be its stock\'s units per time unit) and that dt divides the run. Returns every issue with its path; ok is true when there are none.',
  scope: "read",
  ui: { label: "Check System Dynamics Model", icon: "check" },
  input: { source: SdSource },
  output: z
    .object({
      ok: z.boolean(),
      issues: z.array(SdIssue),
      warnings: z.array(z.string()),
      counts: Counts.nullable(),
    })
    .strict(),
  examples: [{ title: "SIR epidemic", input: { source: { format: "json", model: SIR } } }],
  handler: ({ source }) => {
    const loaded = load(source);
    if (!loaded.ok) return { ok: false, issues: [...loaded.issues], warnings: [], counts: null };
    const { model } = loaded;
    const compiled = compileSd(model);
    return {
      ok: compiled.ok,
      issues: compiled.ok ? [] : [...compiled.issues],
      warnings: [...loaded.warnings],
      counts: {
        stocks: model.stocks.length,
        flows: model.flows.length,
        auxes: model.auxes.length,
        parameters: model.parameters.length,
        lookups: model.lookups.length,
      },
    };
  },
});

export const sdRun = defineCommand({
  name: "sd.run",
  title: "Run system dynamics model",
  use: "Use to integrate a stock-and-flow model and read its time series, e.g. to compare policies by overriding parameters.",
  description:
    "Integrates the model from start to stop with fixed step dt (Euler or RK4; method overrides the model's) and returns time series. overrides sets parameter values for this run only. points caps the rows returned (every step is still integrated; the last step is always included). To check the step size, run again with dt halved and compare final values. Fails with validation_failed listing the problems when the model does not check.",
  scope: "run",
  effects: { destructive: false, idempotent: true, openWorld: false },
  ui: { label: "Run System Dynamics Model", icon: "play" },
  input: {
    source: SdSource,
    overrides: z.record(z.string(), z.number().finite()).default({}),
    method: SdMethod.optional(),
    outputs: z.array(z.string()).min(1).optional().describe("Variables to return; default all."),
    points: z.number().int().min(2).max(5000).default(121),
  },
  output: z
    .object({
      method: SdMethod,
      dt: z.number(),
      steps: z.number().int(),
      times: z.array(z.number()),
      series: z.record(z.string(), z.array(z.number())),
      final: z.record(z.string(), z.number()),
      warnings: z.array(z.string()),
    })
    .strict(),
  examples: [
    {
      title: "SIR with a lower contact rate",
      input: {
        source: { format: "json", model: SIR },
        overrides: { contact_rate: 0.2 },
        outputs: ["Infected", "Recovered"],
        points: 13,
      },
    },
  ],
  handler: (input) => {
    const loaded = load(input.source);
    if (!loaded.ok) refuse(loaded.issues);
    const compiled = compileSd(loaded.model, input.overrides);
    if (!compiled.ok) refuse(compiled.issues);
    const every = Math.ceil(compiled.compiled.steps / (input.points - 1));
    const run = runSd(compiled.compiled, {
      every,
      ...(input.method === undefined ? {} : { method: input.method }),
      ...(input.outputs === undefined ? {} : { outputs: input.outputs }),
    });
    if (!run.ok) refuse(run.issues);
    return { ...run.result, warnings: [...loaded.warnings] };
  },
});

export const sdConvert = defineCommand({
  name: "sd.convert",
  title: "Convert system dynamics model",
  use: "Use to import an XMILE file's text as a Torvel model, or to export a model as XMILE for another tool.",
  description:
    'Converts between Torvel JSON and XMILE 1.0 (the OASIS standard for system dynamics). to "json" reads XMILE (stocks, flows, auxes, graphical functions; arrays, modules, conveyors and queues are refused); to "xmile" writes a document that reads back to the same model. warnings lists what was approximated.',
  scope: "read",
  ui: { label: "Convert System Dynamics Model", icon: "code" },
  input: { source: SdSource, to: z.enum(["json", "xmile"]) },
  output: z.object({ result: SdSource, warnings: z.array(z.string()) }).strict(),
  examples: [
    { title: "Export as XMILE", input: { source: { format: "json", model: SIR }, to: "xmile" } },
  ],
  handler: ({ source, to }) => {
    const loaded = load(source);
    if (!loaded.ok) refuse(loaded.issues);
    const warnings = [...loaded.warnings];
    if (to === "json")
      return { result: { format: "json" as const, model: loaded.model }, warnings };
    return {
      result: { format: "xmile" as const, text: exportXmile(loaded.model, VERSION) },
      warnings,
    };
  },
});
