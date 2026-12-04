import type { Model, ModelObject, Timing } from "@torvel/contracts";
import { divertExpressionFields, stationExpressionFields } from "../validate/conveyor.ts";
import type { ExprType } from "./issues.ts";

// Every field of a model that holds expression text, with the types it takes. Validation checks
// these and the compiler lowers them, so the two cannot disagree about a field.

export interface ExpressionField {
  /** Path inside the object, for issues: `["rule", "cases", 0, "when"]`. */
  readonly path: readonly (string | number)[];
  readonly text: string;
  readonly expected: readonly ExprType[];
  /** Whether an entity is there to read attributes from. */
  readonly entity: boolean;
}

const TIME: readonly ExprType[] = ["number", "duration"];

/** The types an attribute is declared with across the model's entity types. */
function attributeTypes(model: Model, attribute: string, types?: readonly string[]): ExprType[] {
  const out = new Set<ExprType>();
  for (const t of model.entityTypes) {
    if (types !== undefined && !types.includes(t.id)) continue;
    const def = t.attributes[attribute];
    if (def !== undefined) out.add(def.type);
  }
  return [...out];
}

const timing = (t: Timing, path: string): ExpressionField[] =>
  t.kind === "expression"
    ? [{ path: [path, "expr"], text: t.expr, expected: TIME, entity: true }]
    : [];

/** The expression fields of `o`. */
export function expressionFields(o: ModelObject, model: Model): ExpressionField[] {
  switch (o.kind) {
    case "router":
      return o.rule.kind === "condition"
        ? o.rule.cases.map((c, i) => ({
            path: ["rule", "cases", i, "when"],
            text: c.when,
            expected: ["bool"],
            entity: true,
          }))
        : [];
    case "assign":
    case "source": {
      const only = o.kind === "source" ? [o.entityType] : undefined;
      return o.assign.flatMap((a, i): ExpressionField[] =>
        a.value.kind === "expression"
          ? [
              {
                path: ["assign", i, "value", "expr"],
                text: a.value.expr,
                expected: attributeTypes(model, a.attribute, only),
                entity: true,
              },
            ]
          : [],
      );
    }
    case "delay":
      return timing(o.duration, "duration");
    case "processor":
      return timing(o.processTime, "processTime");
    case "conveyor":
    case "transfer":
      return [...stationExpressionFields(o), ...divertExpressionFields(o)];
    case "fleet":
      return o.dispatch.kind === "expression"
        ? [
            {
              path: ["dispatch", "expr"],
              text: o.dispatch.expr,
              expected: ["number"],
              entity: true,
            },
          ]
        : [];
    case "rack":
      return o.putAway.kind === "expression"
        ? [{ path: ["putAway", "expr"], text: o.putAway.expr, expected: ["number"], entity: true }]
        : [];
    case "valve":
      return o.control.kind === "expression"
        ? [{ path: ["control", "expr"], text: o.control.expr, expected: ["number"], entity: false }]
        : [];
    default:
      return [];
  }
}
