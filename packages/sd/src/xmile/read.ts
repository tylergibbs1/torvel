import { type SdIssue, SdModel, type SdModelInput } from "../schema.ts";
import { child, childrenNamed, parseXml, type XmlElement, XmlError } from "./xml.ts";

/**
 * Reads an XMILE 1.0 document (OASIS Standard, 2015) into a model. Supported: one
 * root model of stocks, flows, auxes (with embedded graphical functions), standalone
 * graphical functions, sim_specs and units. Arrays, modules, conveyors and queues are
 * refused with an issue naming them; display-only content (views, styles) is skipped.
 */
export type XmileImport =
  | { readonly ok: true; readonly model: SdModel; readonly warnings: readonly string[] }
  | { readonly ok: false; readonly issues: readonly SdIssue[] };

const UNSUPPORTED = ["module", "group_dimensions", "dimensions"];

/** An XMILE name as a Torvel name: spaces become `_`; other punctuation is refused. */
function nameOf(raw: string, issues: SdIssue[]): string {
  const name = raw
    .trim()
    .replace(/\\n/g, " ")
    .replace(/[\s_]+/g, "_");
  if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(name)) {
    issues.push({
      code: "xmile",
      path: `variables.${raw}`,
      message: `the name "${raw}" needs only letters, digits and spaces, starting with a letter`,
    });
  }
  return name;
}

function numberOf(text: string | undefined, path: string, issues: SdIssue[]): number | undefined {
  if (text === undefined || text.trim() === "") return undefined;
  const n = Number(text.trim());
  if (!Number.isFinite(n)) {
    issues.push({ code: "xmile", path, message: `"${text}" is not a number` });
    return undefined;
  }
  return n;
}

function list(e: XmlElement | undefined): number[] {
  if (e === undefined) return [];
  const sep = e.attrs.sep ?? ",";
  return e.text
    .split(sep)
    .map((s) => s.trim())
    .filter((s) => s !== "")
    .map(Number);
}

function table(gf: XmlElement, path: string, issues: SdIssue[]) {
  const type = (gf.attrs.type ?? "continuous").toLowerCase();
  if (type === "discrete") {
    issues.push({ code: "xmile", path, message: "discrete graphical functions are not supported" });
  }
  const ys = list(child(gf, "ypts"));
  let xs = list(child(gf, "xpts"));
  const scale = child(gf, "xscale");
  if (xs.length === 0 && scale !== undefined) {
    const min = Number(scale.attrs.min);
    const max = Number(scale.attrs.max);
    const n = ys.length;
    xs = ys.map((_, i) => (n === 1 ? min : min + ((max - min) * i) / (n - 1)));
  }
  if (xs.length !== ys.length || xs.some((x) => !Number.isFinite(x))) {
    issues.push({ code: "xmile", path, message: "the graphical function's x and y points differ" });
  }
  return {
    points: xs.map((x, i) => [x, ys[i] ?? 0] as [number, number]),
    extrapolate: type === "extrapolate",
  };
}

const NUMERIC = /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/;

/** A constant equation as a number, so a model survives export and import unchanged. */
const equationOf = (eqn: string | undefined): number | string =>
  eqn === undefined || eqn === "" ? 0 : NUMERIC.test(eqn) ? Number(eqn) : eqn;

const textOf = (e: XmlElement, name: string) => {
  const c = child(e, name);
  return c === undefined ? undefined : c.text.trim();
};

/** Parses XMILE text into a validated model, or lists what stops it. */
export function importXmile(text: string): XmileImport {
  let root: XmlElement;
  try {
    root = parseXml(text);
  } catch (err) {
    if (!(err instanceof XmlError)) throw err;
    return { ok: false, issues: [{ code: "xmile", path: "", message: err.message }] };
  }
  const issues: SdIssue[] = [];
  const warnings: string[] = [];
  if (root.name !== "xmile") {
    return { ok: false, issues: [{ code: "xmile", path: "", message: "the root is not <xmile>" }] };
  }
  const models = childrenNamed(root, "model");
  const model = models.find((m) => m.attrs.name === undefined) ?? models[0];
  if (model === undefined) {
    return { ok: false, issues: [{ code: "xmile", path: "", message: "no <model> element" }] };
  }
  if (models.length > 1) warnings.push("only the root model was read; submodels are skipped");
  const specs = child(model, "sim_specs") ?? child(root, "sim_specs");
  if (specs === undefined) {
    return { ok: false, issues: [{ code: "xmile", path: "sim_specs", message: "no <sim_specs>" }] };
  }
  const method = (specs.attrs.method ?? "euler").split(",")[0]?.trim().toLowerCase();
  if (method !== "euler" && method !== "rk4") {
    warnings.push(`integration method "${specs.attrs.method}" runs as rk4`);
  }
  const dtEl = child(specs, "dt");
  let dt = numberOf(dtEl?.text, "sim_specs.dt", issues) ?? 1;
  if (dtEl?.attrs.reciprocal === "true") dt = 1 / dt;

  const variables = child(model, "variables");
  type Part<K extends keyof SdModelInput> = NonNullable<SdModelInput[K]>;
  const out: {
    stocks: Part<"stocks">;
    flows: Part<"flows">;
    auxes: Part<"auxes">;
    parameters: Part<"parameters">;
    lookups: Part<"lookups">;
  } = { stocks: [], flows: [], auxes: [], parameters: [], lookups: [] };
  const opt = <K extends string>(key: K, value: string | undefined) =>
    (value === undefined || value === "" ? {} : { [key]: value }) as Partial<Record<K, string>>;

  for (const v of variables?.children ?? []) {
    const path = `variables.${v.attrs.name ?? v.name}`;
    if (UNSUPPORTED.includes(v.name) || child(v, "dimensions") !== undefined) {
      issues.push({
        code: "xmile",
        path,
        message: `<${v.name}> with arrays or modules is not supported`,
      });
      continue;
    }
    const raw = v.attrs.name;
    if (raw === undefined) {
      if (v.name !== "group") warnings.push(`an unnamed <${v.name}> was skipped`);
      continue;
    }
    const name = nameOf(raw, issues);
    const eqn = textOf(v, "eqn");
    const common = { name, ...opt("units", textOf(v, "units")), ...opt("doc", textOf(v, "doc")) };
    switch (v.name) {
      case "stock": {
        for (const bad of ["conveyor", "queue"]) {
          if (child(v, bad))
            issues.push({ code: "xmile", path, message: `${bad} stocks are not supported` });
        }
        if (child(v, "non_negative")) warnings.push(`${name}: non-negative stocks run unclamped`);
        out.stocks.push({
          ...common,
          initial: equationOf(eqn),
          inflows: childrenNamed(v, "inflow").map((f) => nameOf(f.text, issues)),
          outflows: childrenNamed(v, "outflow").map((f) => nameOf(f.text, issues)),
        });
        break;
      }
      case "flow":
        out.flows.push({ ...common, equation: equationOf(eqn) });
        break;
      case "aux": {
        const gf = child(v, "gf");
        const constant = eqn !== undefined && NUMERIC.test(eqn);
        if (gf !== undefined) {
          out.auxes.push({ ...common, equation: eqn ?? "TIME", lookup: table(gf, path, issues) });
        } else if (constant) {
          out.parameters.push({ ...common, value: Number(eqn) });
        } else out.auxes.push({ ...common, equation: equationOf(eqn) });
        break;
      }
      case "gf":
        out.lookups.push({ name, ...opt("units", textOf(v, "units")), ...table(v, path, issues) });
        break;
      default:
        warnings.push(`<${v.name}> ${raw} was skipped`);
    }
  }
  if (issues.length > 0) return { ok: false, issues };

  const parsed = SdModel.safeParse({
    name: textOf(child(root, "header") ?? root, "name") || "model",
    time: {
      start: numberOf(textOf(specs, "start"), "sim_specs.start", issues) ?? 0,
      stop: numberOf(textOf(specs, "stop"), "sim_specs.stop", issues) ?? 0,
      dt,
      units: specs.attrs.time_units ?? "day",
    },
    method: method === "euler" ? "euler" : "rk4",
    ...out,
  });
  if (!parsed.success) {
    return {
      ok: false,
      issues: parsed.error.issues.map((i) => ({
        code: "schema" as const,
        path: i.path.join("."),
        message: i.message,
      })),
    };
  }
  return { ok: true, model: parsed.data, warnings };
}
