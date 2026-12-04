import {
  beltLength,
  type DivertRule,
  type Model,
  type ModelObject,
  type ObjectOfKind,
  type ValidationIssue,
} from "@torvel/contracts";
import { beltTicks, drawnBelt, metresOf } from "../compile/conveyor.ts";
import type { ExpressionField } from "../expr/fields.ts";
import { error, warning } from "../issues.ts";
import { durationTicks, timingTicks } from "../ticks.ts";
import { type FamilyCheck, type FamilyCheckInput, type FamilyDurations, label } from "./shared.ts";

// Checks of the conveyor family (packages/contracts/src/objects/conveyor.ts).

type Junction = ObjectOfKind<"conveyor"> | ObjectOfKind<"transfer">;

const isJunction = (o: ModelObject): o is Junction =>
  o.kind === "conveyor" || o.kind === "transfer";

const constant = (ticks: number | null) =>
  ticks === null ? null : { kind: "constant" as const, ticks };

export const CONVEYOR_DURATIONS: FamilyDurations<"conveyor"> = {
  conveyor: (o) => [
    // A drawn length is known only with the layout; it is never zero.
    {
      field: "length",
      ticks: o.length === "drawn" ? "computed" : constant(beltTicks(metresOf(o.length), o.speed)),
    },
    ...o.belt.stations.map((s, i) => ({
      field: `belt.stations[${i}].time`,
      ticks: timingTicks(s.time),
    })),
  ],
  transfer: (o) => [
    { field: "passTime", ticks: constant(durationTicks(o.passTime)) },
    { field: "turnTime", ticks: constant(durationTicks(o.turnTime)) },
  ],
};

/** Outputs a belt or transfer may have: any number with a divert, else one. */
export const divertOutputs = (o: ModelObject): number =>
  isJunction(o) && o.divert !== undefined ? Number.POSITIVE_INFINITY : 0;

const divertTargets = (d: DivertRule): string[] =>
  d.kind === "roundRobin"
    ? d.to
    : d.kind === "condition"
      ? [...d.cases.map((c) => c.to), d.default]
      : [...d.to, d.default];

/** A divert's condition cases, typed as conditions on the item. */
export function divertExpressionFields(o: ModelObject): ExpressionField[] {
  if (!isJunction(o) || o.divert?.kind !== "condition") return [];
  return o.divert.cases.map((c, i) => ({
    path: ["divert", "cases", i, "when"],
    text: c.when,
    expected: ["bool"],
    entity: true,
  }));
}

/** Station times given as expressions. */
export function stationExpressionFields(o: ModelObject): ExpressionField[] {
  if (o.kind !== "conveyor") return [];
  return o.belt.stations.flatMap((s, i): ExpressionField[] =>
    s.time.kind === "expression"
      ? [
          {
            path: ["belt", "stations", i, "time", "expr"],
            text: s.time.expr,
            expected: ["number", "duration"],
            entity: true,
          },
        ]
      : [],
  );
}

function beltIssues(o: ObjectOfKind<"conveyor">, input: FamilyCheckInput): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const bad = (message: string, path: (string | number)[]) =>
    issues.push(error("invalid_conveyor", `${label(o)} ${message}`, { objectId: o.id, path }));
  const drawn = drawnBelt(input.layout, o.id);
  let metres: number | null = null;
  if (o.length === "drawn") {
    if (drawn === undefined)
      bad("takes its length from its drawn belt, but the layout has no belt for it", ["length"]);
    else metres = beltLength(drawn);
  } else {
    metres = metresOf(o.length);
    if (drawn !== undefined) {
      const length = beltLength(drawn);
      if (Math.abs(length - metres) > 0.01 * metres)
        issues.push(
          warning(
            "layout_mismatch",
            `${label(o)} is drawn ${length.toFixed(2)} m long but uses ${metres.toFixed(2)} m; set length to "drawn" to follow the drawing`,
            { objectId: o.id, path: ["length"] },
          ),
        );
    }
  }
  const pitch = metresOf(o.itemLength) + metresOf(o.gap);
  if ((beltTicks(pitch, o.speed) ?? 0) < 1)
    bad("moves an item length plus gap in under 1 ms; lengthen the items or slow the belt", [
      "itemLength",
    ]);
  if (metres !== null) {
    const ticks = beltTicks(metres, o.speed);
    if (ticks === null) bad("is too long for its speed to represent in ms ticks", ["length"]);
    else if (ticks < 1) bad("is shorter than 1 ms of travel at its speed", ["length"]);
    o.belt.stations.forEach((s, i) => {
      const at = beltTicks(metresOf(s.position), o.speed) ?? 0;
      if (metresOf(s.position) > metres || at < 1)
        bad(
          `has station ${i + 1} at ${metresOf(s.position)} m; stations stand after the start and no further than the end (${metres} m)`,
          ["belt", "stations", i, "position"],
        );
    });
  }
  return issues;
}

/** Merge order, divert targets and straight pairs name the object's own connections. */
function junctionIssues(o: Junction, input: FamilyCheckInput, model: Model): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const at = (path: (string | number)[]) => ({ objectId: o.id, path });
  const inputs = input.graph.inputs.get(o.id) ?? [];
  const outputs = input.graph.outputs.get(o.id) ?? [];
  if (o.merge.kind === "priority") {
    const order = new Set<string>(o.merge.order);
    if (
      order.size !== o.merge.order.length ||
      inputs.some((i) => !order.has(i)) ||
      order.size !== new Set(inputs).size
    )
      issues.push(
        error(
          "invalid_conveyor",
          `${label(o)} ranks its inputs [${o.merge.order.join(", ")}] but is fed by [${inputs.join(", ")}]; list each input once`,
          at(["merge", "order"]),
        ),
      );
  }
  const d = o.divert;
  if (d === undefined) return issues;
  const targets = divertTargets(d);
  if (d.kind === "roundRobin" && new Set(d.to).size !== d.to.length)
    issues.push(
      error("invalid_conveyor", `${label(o)} lists an output twice`, at(["divert", "to"])),
    );
  for (const t of new Set(targets))
    if (!outputs.includes(t))
      issues.push(
        error(
          "invalid_conveyor",
          `${label(o)} diverts to "${t}", which is not one of its connected outputs`,
          at(["divert"]),
        ),
      );
  for (const out of outputs)
    if (!targets.includes(out))
      issues.push(
        warning(
          "invalid_conveyor",
          `${label(o)} is connected to "${out}" but its divert never chooses it`,
          at(["divert"]),
        ),
      );
  if (d.kind === "destination") {
    const text = model.entityTypes.some((t) => t.attributes[d.attribute]?.type === "string");
    if (!text)
      issues.push(
        error(
          "attribute_mismatch",
          `${label(o)} diverts by destination attribute "${d.attribute}", which no entity type has as text`,
          at(["divert", "attribute"]),
        ),
      );
  }
  return issues;
}

function transferIssues(o: ObjectOfKind<"transfer">, input: FamilyCheckInput): ValidationIssue[] {
  const inputs = input.graph.inputs.get(o.id) ?? [];
  const outputs = input.graph.outputs.get(o.id) ?? [];
  return o.straight.flatMap((p, i) =>
    inputs.includes(p.from) && outputs.includes(p.to)
      ? []
      : [
          error(
            "invalid_conveyor",
            `${label(o)} lists "${p.from}" to "${p.to}" as straight, but that is not one of its inputs and outputs`,
            { objectId: o.id, path: ["straight", i] },
          ),
        ],
  );
}

/** Belts drawn in the layout name conveyors. */
function beltBindingIssues(model: Model, input: FamilyCheckInput): ValidationIssue[] {
  const conveyors = new Set(
    model.objects.filter((o) => o.kind === "conveyor").map((o) => o.id as string),
  );
  return (input.layout?.belts ?? []).flatMap((b) =>
    conveyors.has(b.id)
      ? []
      : [warning("layout_mismatch", `Layout draws belt "${b.id}", which is not a conveyor`)],
  );
}

const conveyorIssues: FamilyCheck = (model, input) => [
  ...model.objects.flatMap((o) => [
    ...(o.kind === "conveyor" ? beltIssues(o, input) : []),
    ...(o.kind === "transfer" ? transferIssues(o, input) : []),
    ...(isJunction(o) ? junctionIssues(o, input, model) : []),
  ]),
  ...beltBindingIssues(model, input),
];

export const CONVEYOR_CHECKS: readonly FamilyCheck[] = [conveyorIssues];
