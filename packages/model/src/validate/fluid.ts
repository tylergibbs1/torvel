import { baseAmount, type Model, type ModelObject, type ValidationIssue } from "@torvel/contracts";
import {
  type FluidGraph,
  type FluidObject,
  fluidGraph,
  isConduit,
  networksOf,
  unitDimensions,
} from "../fluid.ts";
import { error } from "../issues.ts";
import { type FamilyCheck, type FamilyDurations, label } from "./shared.ts";

// Checks of the fluid family (packages/contracts/src/objects/fluid.ts); the rules are in
// docs/simulation-semantics.md, "Fluid and bulk".

/** A filler or discharger always takes time (its amount over its rate), never zero. */
const bulkTime = [{ field: "rate", ticks: "computed" as const }];

export const FLUID_DURATIONS: FamilyDurations<"fluid"> = {
  bulkSupply: () => [],
  tank: () => [],
  pipe: () => [],
  valve: () => [],
  blender: () => [],
  bulkDrain: () => [],
  filler: () => bulkTime,
  discharger: () => bulkTime,
};

const SENDS: ReadonlySet<string> = new Set([
  "tank",
  "bulkSupply",
  "blender",
  "discharger",
  "pipe",
  "valve",
]);
const TAKES: ReadonlySet<string> = new Set([
  "tank",
  "bulkDrain",
  "blender",
  "filler",
  "pipe",
  "valve",
]);

function fluidIssues(model: Model): ValidationIssue[] {
  const g = fluidGraph(model);
  if (g.objects.length === 0) return [];
  return [
    ...connectionIssues(g),
    ...g.objects.flatMap((o) => objectIssues(o, g, model)),
    ...loopIssues(g),
    ...unitIssues(g),
  ];
}

const bad = (o: { readonly id: string }, message: string, path?: (string | number)[]) =>
  error("invalid_fluid", message, { objectId: o.id, ...(path === undefined ? {} : { path }) });

function connectionIssues(g: FluidGraph): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  for (const c of g.connections) {
    const from = g.byId.get(c.from);
    const to = g.byId.get(c.to);
    if (from === undefined || to === undefined) continue; // reported as unknown_reference
    if (!SENDS.has(from.kind))
      issues.push(bad(from, `${label(from)} sends no fluid, so it cannot connect to ${label(to)}`));
    else if (!TAKES.has(to.kind))
      issues.push(bad(to, `${label(to)} takes no fluid, so ${label(from)} cannot connect to it`));
    else if (!isConduit(from) && !isConduit(to))
      issues.push(
        bad(
          from,
          `${label(from)} connects to ${label(to)} directly; put a pipe or valve between them`,
        ),
      );
  }
  return issues;
}

function objectIssues(o: FluidObject, g: FluidGraph, model: Model): ValidationIssue[] {
  const ins = g.inputs.get(o.id) ?? [];
  const outs = g.outputs.get(o.id) ?? [];
  const issues: ValidationIssue[] = [];
  const need = (ok: boolean, message: string, path?: (string | number)[]) => {
    if (!ok) issues.push(bad(o, `${label(o)} ${message}`, path));
  };
  switch (o.kind) {
    case "pipe":
    case "valve":
      need(ins.length > 0, "has no fluid input");
      need(outs.length > 0, "has no fluid output");
      break;
    case "bulkSupply":
    case "discharger":
      need(outs.length > 0, "has no pipe or valve to send fluid into");
      break;
    case "bulkDrain":
    case "filler":
      need(ins.length > 0, "has no pipe or valve to take fluid from");
      break;
    case "blender": {
      need(outs.length > 0, "has no pipe or valve to send its blend into");
      const listed = o.recipe.map((r) => r.input as string);
      o.recipe.forEach((r, i) => {
        need(ins.includes(r.input), `lists "${r.input}" in its recipe, which does not feed it`, [
          "recipe",
          i,
          "input",
        ]);
        need(listed.indexOf(r.input) === i, `lists "${r.input}" twice in its recipe`, [
          "recipe",
          i,
        ]);
      });
      for (const i of ins)
        need(listed.includes(i), `is fed by "${i}", which its recipe does not list`);
      break;
    }
    case "tank":
      issues.push(...tankIssues(o, g));
      break;
  }
  issues.push(...attributeIssues(o, model));
  return issues;
}

function tankIssues(o: Extract<FluidObject, { kind: "tank" }>, g: FluidGraph): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const capacity = baseAmount(o.capacity);
  const initial = o.initial === undefined ? 0 : baseAmount(o.initial);
  if (initial > capacity)
    issues.push(bad(o, `${label(o)} starts with more than its capacity`, ["initial"]));
  if (initial > 0 && o.product === undefined)
    issues.push(bad(o, `${label(o)} starts with content; say which product it holds`, ["product"]));
  o.thresholds.forEach((t, i) => {
    if ((t.kind === "high" || t.kind === "low") && !(baseAmount(t.level) < capacity))
      issues.push(
        bad(o, `${label(o)} has a ${t.kind} threshold at or above its capacity`, [
          "thresholds",
          i,
          "level",
        ]),
      );
    t.actions.forEach((a, j) => {
      const valve = g.byId.get(a.valve);
      const path = ["thresholds", i, "actions", j, "valve"];
      if (valve === undefined || valve.kind !== "valve")
        issues.push(bad(o, `${label(o)} sets "${a.valve}", which is not a valve`, path));
      else if (valve.control.kind !== "fixed")
        issues.push(
          bad(o, `${label(o)} sets ${label(valve)}, whose opening is an expression`, path),
        );
    });
  });
  return issues;
}

/** Attributes a filler writes and a discharger reads must be declared with the right type. */
function attributeIssues(o: ModelObject, model: Model): ValidationIssue[] {
  const wants: { attribute: string; type: "number" | "string"; path: string }[] = [];
  if (o.kind === "filler") {
    if (o.amountAttribute !== undefined)
      wants.push({ attribute: o.amountAttribute, type: "number", path: "amountAttribute" });
    if (o.productAttribute !== undefined)
      wants.push({ attribute: o.productAttribute, type: "string", path: "productAttribute" });
  }
  if (o.kind === "discharger" && o.amount.kind === "attribute")
    wants.push({ attribute: o.amount.attribute, type: "number", path: "amount" });
  return wants.flatMap((w) =>
    model.entityTypes.some((t) => t.attributes[w.attribute]?.type === w.type)
      ? []
      : [
          bad(
            o,
            `${label(o)} uses attribute "${w.attribute}", which no entity type declares as a ${w.type === "string" ? "text" : "number"}`,
            [w.path],
          ),
        ],
  );
}

function loopIssues(g: FluidGraph): ValidationIssue[] {
  const state = new Map<string, "open" | "done">();
  const issues: ValidationIssue[] = [];
  const visit = (id: string, path: string[]): void => {
    state.set(id, "open");
    for (const next of g.outputs.get(id) ?? []) {
      const s = state.get(next);
      if (s === "open") {
        const loop = [...path.slice(path.indexOf(next)), id];
        const at = g.byId.get(next);
        if (at !== undefined)
          issues.push(
            bad(
              at,
              `Fluid flows in a loop (${[...loop, next].join(" → ")}); recirculation is not supported`,
            ),
          );
      } else if (s === undefined) visit(next, [...path, id]);
    }
    state.set(id, "done");
  };
  for (const o of g.objects) if (!state.has(o.id)) visit(o.id, []);
  return issues;
}

function unitIssues(g: FluidGraph): ValidationIssue[] {
  const nets = networksOf(g);
  const first = new Map<string, { id: string; field: string; dimension: string }>();
  const issues: ValidationIssue[] = [];
  for (const o of g.objects) {
    const net = nets.get(o.id) as string;
    for (const u of unitDimensions(o)) {
      const seen = first.get(net);
      if (seen === undefined) first.set(net, { id: o.id, ...u });
      else if (seen.dimension !== u.dimension)
        issues.push(
          bad(
            o,
            `${label(o)} measures ${u.field} by ${u.dimension}, but its network measures by ${seen.dimension} ("${seen.id}" ${seen.field}); use one of litres and m³ or kg and t`,
            u.field.split("."),
          ),
        );
    }
  }
  return issues;
}

export const FLUID_CHECKS: readonly FamilyCheck[] = [fluidIssues];
