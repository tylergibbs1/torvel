import { AbmModel, validateAbm } from "@torvel/abm";
import { TorvelError } from "@torvel/contracts";
import { compileSd, SdModel } from "@torvel/sd";
import { z } from "zod";
import { DynamicsDocument } from "./document.ts";
import { type HybridIssue, HybridModel } from "./schema.ts";

/**
 * Edits to a project's dynamics document, so the stock-and-flow and statechart
 * canvases, the CLI and agents change it the same way (one undo step per batch).
 */

const SdParts = SdModel.shape;
const Stock = SdParts.stocks.unwrap().element;
const Flow = SdParts.flows.unwrap().element;
const Aux = SdParts.auxes.unwrap().element;
const Parameter = SdParts.parameters.unwrap().element;
const Lookup = SdParts.lookups.unwrap().element;
const AbmParts = AbmModel.shape;
const AgentType = AbmParts.agentTypes.element;
const Diagram = z.enum(["stockFlow", "statechart"]);

/** Fine-grained edits to the SD model; each needs one (set_sd) first. */
const SdEdit = z.discriminatedUnion("op", [
  /** Adds the variable, or replaces the one of that kind with its name. */
  z.discriminatedUnion("kind", [
    z
      .object({ op: z.literal("put_sd_variable"), kind: z.literal("stock"), variable: Stock })
      .strict(),
    z
      .object({ op: z.literal("put_sd_variable"), kind: z.literal("flow"), variable: Flow })
      .strict(),
    z.object({ op: z.literal("put_sd_variable"), kind: z.literal("aux"), variable: Aux }).strict(),
    z
      .object({
        op: z.literal("put_sd_variable"),
        kind: z.literal("parameter"),
        variable: Parameter,
      })
      .strict(),
  ]),
  /** Removes a variable, its place on the diagram, and its name from stocks' inflows and outflows. */
  z.object({ op: z.literal("remove_sd_variable"), name: z.string().min(1) }).strict(),
  z.object({ op: z.literal("put_lookup"), lookup: Lookup }).strict(),
  z.object({ op: z.literal("remove_lookup"), name: z.string().min(1) }).strict(),
  z.object({ op: z.literal("set_sd_time"), time: SdParts.time, method: SdParts.method }).strict(),
]);

/** Fine-grained edits to the agent-based model; each needs one (set_abm) first. */
const AbmEdit = z.discriminatedUnion("op", [
  /** Adds the agent type, or replaces the one with its name. */
  z.object({ op: z.literal("put_agent_type"), agentType: AgentType }).strict(),
  z.object({ op: z.literal("remove_agent_type"), name: z.string().min(1) }).strict(),
  z.object({ op: z.literal("set_populations"), populations: AbmParts.populations }).strict(),
  z.object({ op: z.literal("set_environment"), environment: AbmParts.environment }).strict(),
  z.object({ op: z.literal("set_abm_time"), time: AbmParts.time }).strict(),
]);

/**
 * One edit. Fine-grained SD and agent edits sit one level down (`{op: "sd", edit}`), so
 * the tool definition agents receive stays small; the full shapes are in the catalog.
 */
export const DynamicsOp = z.discriminatedUnion("op", [
  z.object({ op: z.literal("set_sd"), model: SdModel.nullable() }).strict(),
  z.object({ op: z.literal("set_abm"), model: AbmModel.nullable() }).strict(),
  z.object({ op: z.literal("sd"), edit: SdEdit }).strict(),
  z.object({ op: z.literal("abm"), edit: AbmEdit }).strict(),
  z.object({ op: z.literal("set_couplings"), couplings: HybridModel.shape.couplings }).strict(),
  /** Places a node: an SD variable name (stockFlow) or `type.state` (statechart). */
  z
    .object({
      op: z.literal("move_node"),
      diagram: Diagram,
      key: z.string().min(1),
      x: z.number().finite(),
      y: z.number().finite(),
    })
    .strict(),
]);
export type DynamicsOp = z.infer<typeof DynamicsOp>;

const missing = (what: string, set: string): never => {
  throw new TorvelError("invalid_input", `There is no ${what} yet; add one with ${set} first.`);
};
const same = (a: string, b: string) =>
  a.toLowerCase().replace(/[ _]+/g, "_") === b.toLowerCase().replace(/[ _]+/g, "_");
const put = <T extends { name: string }>(list: readonly T[], item: T): T[] => {
  const i = list.findIndex((x) => same(x.name, item.name));
  return i < 0 ? [...list, item] : list.map((x, j) => (j === i ? item : x));
};
const without = <T extends { name: string }>(list: readonly T[], name: string): T[] =>
  list.filter((x) => !same(x.name, name));
const omit = (
  r: Readonly<Record<string, { x: number; y: number }>>,
  drop: (k: string) => boolean,
) => Object.fromEntries(Object.entries(r).filter(([k]) => !drop(k)));

type Edit =
  | Exclude<DynamicsOp, { op: "sd" } | { op: "abm" }>
  | z.infer<typeof SdEdit>
  | z.infer<typeof AbmEdit>;

const unwrap = (op: DynamicsOp): Edit => (op.op === "sd" || op.op === "abm" ? op.edit : op);

function step(d: DynamicsDocument, op: Edit): DynamicsDocument {
  const m = d.model;
  const sd = () => m.sd ?? missing("system dynamics model", "set_sd");
  const abm = () => m.abm ?? missing("agent-based model", "set_abm");
  const withSd = (next: SdModel): DynamicsDocument => ({ ...d, model: { ...m, sd: next } });
  const withAbm = (next: AbmModel): DynamicsDocument => ({ ...d, model: { ...m, abm: next } });
  switch (op.op) {
    case "set_sd": {
      const { sd: _, ...rest } = m;
      return op.model === null
        ? { ...d, model: rest, diagram: { ...d.diagram, stockFlow: {} } }
        : withSd(op.model);
    }
    case "set_abm": {
      const { abm: _, ...rest } = m;
      return op.model === null
        ? { ...d, model: rest, diagram: { ...d.diagram, statechart: {} } }
        : withAbm(op.model);
    }
    case "set_couplings":
      return { ...d, model: { ...m, couplings: op.couplings } };
    case "put_sd_variable": {
      const s = sd();
      switch (op.kind) {
        case "stock":
          return withSd({ ...s, stocks: put(s.stocks, op.variable) });
        case "flow":
          return withSd({ ...s, flows: put(s.flows, op.variable) });
        case "aux":
          return withSd({ ...s, auxes: put(s.auxes, op.variable) });
        case "parameter":
          return withSd({ ...s, parameters: put(s.parameters, op.variable) });
      }
      break;
    }
    case "remove_sd_variable": {
      const s = sd();
      const unlink = (names: readonly string[]) => names.filter((n) => !same(n, op.name));
      return {
        ...withSd({
          ...s,
          stocks: without(s.stocks, op.name).map((st) => ({
            ...st,
            inflows: unlink(st.inflows),
            outflows: unlink(st.outflows),
          })),
          flows: without(s.flows, op.name),
          auxes: without(s.auxes, op.name),
          parameters: without(s.parameters, op.name),
        }),
        diagram: { ...d.diagram, stockFlow: omit(d.diagram.stockFlow, (k) => same(k, op.name)) },
      };
    }
    case "put_lookup":
      return withSd({ ...sd(), lookups: put(sd().lookups, op.lookup) });
    case "remove_lookup":
      return withSd({ ...sd(), lookups: without(sd().lookups, op.name) });
    case "set_sd_time":
      return withSd({ ...sd(), time: op.time, method: op.method });
    case "put_agent_type":
      return withAbm({ ...abm(), agentTypes: put(abm().agentTypes, op.agentType) });
    case "remove_agent_type":
      return {
        ...withAbm({ ...abm(), agentTypes: without(abm().agentTypes, op.name) }),
        diagram: {
          ...d.diagram,
          statechart: omit(d.diagram.statechart, (k) => k.startsWith(`${op.name}.`)),
        },
      };
    case "set_populations":
      return withAbm({ ...abm(), populations: op.populations });
    case "set_environment":
      return withAbm({ ...abm(), environment: op.environment });
    case "set_abm_time":
      return withAbm({ ...abm(), time: op.time });
    case "move_node":
      return {
        ...d,
        diagram: {
          ...d.diagram,
          [op.diagram]: { ...d.diagram[op.diagram], [op.key]: { x: op.x, y: op.y } },
        },
      };
  }
}

/** Applies every op or none; the result must still be a valid document. */
export function applyDynamics(doc: DynamicsDocument, ops: readonly DynamicsOp[]): DynamicsDocument {
  const next = ops.map(unwrap).reduce(step, doc);
  const parsed = DynamicsDocument.safeParse(next);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw new TorvelError(
      "invalid_input",
      `The edits would produce an invalid dynamics document: ${first?.path.join(".")}: ${first?.message}`,
    );
  }
  return parsed.data;
}

/** Problems in the SD and agent parts on their own (hybrid.validate also checks the couplings). */
export function dynamicsIssues(doc: DynamicsDocument): HybridIssue[] {
  const issues: HybridIssue[] = [];
  const { sd, abm, couplings } = doc.model;
  if (sd !== undefined) {
    const compiled = compileSd(sd);
    if (!compiled.ok) {
      for (const i of compiled.issues) {
        issues.push({ code: "sd", path: `sd.${i.path}`, message: i.message });
      }
    }
  }
  if (abm !== undefined) {
    const sources = couplings.flatMap((c) => (c.kind === "agentSource" ? [c.source] : []));
    for (const i of validateAbm(abm, sources)) {
      issues.push({ code: "abm", path: `abm.${i.path}`, message: i.message });
    }
  }
  return issues;
}
