import {
  Amount,
  AmountUnit,
  type FlowRate,
  FlowRateUnit,
  type FluidKind,
  Priority,
  type TankThreshold,
  ValveOpening,
} from "@torvel/contracts";
import type { BlockOfKind, ModelDocument } from "../../data/types.ts";
import { t } from "../../locales/t.ts";
import { choice, contractRange, type NumberRange, number } from "./controls.tsx";
import { openingExpression, productName, quantity } from "./fluid-controls.tsx";
import { fieldsFor, type SectionSpec } from "./form-spec.tsx";

// Properties of the fluid family (packages/contracts/src/objects/fluid.ts). Each block holds the
// object's own fields (`spec`), so every edit replaces the spec with the field changed.

/** Positive amounts and rates have no inclusive bound in the contract; these sit inside it. */
const AMOUNT: NumberRange = { integer: false, min: 0.001, max: null };
const RATE: NumberRange = { integer: false, min: 0.001, max: null };
const LEVEL = contractRange(Amount.shape.value);
const OPENING = contractRange(ValveOpening);
const PRIORITY = contractRange(Priority);

const amount = () => quantity(AmountUnit.options, AMOUNT);
const level = () => quantity(AmountUnit.options, LEVEL);
const rate = () => quantity(FlowRateUnit.options, RATE);

const DEFAULT_RATE: FlowRate = { value: 10, unit: "L/s" };
const byModel = () => t("form.fluid.byModel");

const supply = fieldsFor<"bulkSupply">();
const drain = fieldsFor<"bulkDrain">();
const tank = fieldsFor<"tank">();
const pipe = fieldsFor<"pipe">();
const valve = fieldsFor<"valve">();
const blender = fieldsFor<"blender">();
const filler = fieldsFor<"filler">();
const discharger = fieldsFor<"discharger">();

/** A fluid block's spec, whatever its kind. */
const specOf = (b: BlockOfKind<FluidKind>): Readonly<Record<string, unknown>> => b.spec;

/** Replaces some of a block's spec fields; `undefined` removes an optional one. */
const patched = <K extends FluidKind>(b: BlockOfKind<K>, changes: object) =>
  ({
    spec: Object.fromEntries(
      Object.entries({ ...specOf(b), ...changes }).filter(([, v]) => v !== undefined),
    ),
  }) as unknown as Partial<Omit<BlockOfKind<K>, "id" | "kind">>;

/** A rate limit that may be left out (unlimited): whether there is one, and what it is. */
function rateLimit<K extends "bulkSupply" | "bulkDrain" | "blender">(
  field: ReturnType<typeof fieldsFor<K>>,
  key: "rate" | "maxRate",
  disclosure: "essential" | "more",
): SectionSpec<K> {
  const limitOf = (b: BlockOfKind<K>) => specOf(b)[key] as FlowRate | undefined;
  return {
    id: "limit",
    disclosure,
    title: () => t("form.fluid.rate"),
    summary: (b) => {
      const r = limitOf(b);
      return r === undefined ? t("form.fluid.unlimited") : `${r.value} ${r.unit}`;
    },
    fields: [
      field({
        id: `${key}.limited`,
        label: () => t("form.fluid.limit"),
        control: choice(
          [
            { value: "none", label: () => t("form.fluid.limitNone") },
            { value: "upTo", label: () => t("form.fluid.limitUpTo") },
          ],
          "segmented",
        ),
        fromModel: (b) => (limitOf(b) === undefined ? "none" : "upTo"),
        toCommand: (v, b) => patched(b, { [key]: v === "upTo" ? DEFAULT_RATE : undefined }),
      }),
      field({
        id: key,
        label: () => t("form.fluid.maxRate"),
        visible: (b) => limitOf(b) !== undefined,
        control: rate(),
        fromModel: (b) => limitOf(b) ?? DEFAULT_RATE,
        toCommand: (r, b) => patched(b, { [key]: r }),
      }),
    ],
  };
}

function thresholdText(th: TankThreshold, doc: ModelDocument): string {
  const at =
    th.kind === "high" || th.kind === "low"
      ? t(`form.tank.${th.kind}`, { level: `${th.level.value} ${th.level.unit}` })
      : t(`form.tank.${th.kind}`);
  const actions = th.actions.map((a) =>
    t("form.tank.sets", {
      valve: doc.blocks[a.valve]?.name ?? a.valve,
      opening: `${Math.round(a.opening * 100)}%`,
    }),
  );
  return [at, ...actions].join(", ");
}

const conduitFields = <K extends "pipe" | "valve">(field: ReturnType<typeof fieldsFor<K>>) => [
  field({
    id: "maxRate",
    label: () => t("form.fluid.maxRate"),
    assumption: "maxRate",
    control: rate(),
    fromModel: (b) => specOf(b).maxRate as FlowRate,
    toCommand: (maxRate, b) => patched(b, { maxRate }),
  }),
  field({
    id: "priority",
    label: () => t("form.fluid.priority"),
    hint: () => t("form.fluid.priorityHint"),
    control: number(PRIORITY),
    fromModel: (b) => specOf(b).priority as number,
    toCommand: (priority, b) => patched(b, { priority }),
  }),
];

const DEFAULT_LINE = { volume: { value: 100, unit: "L" } as Amount, product: "water" };

export const FLUID_FORMS: { readonly [K in FluidKind]: readonly SectionSpec<K>[] } = {
  bulkSupply: [
    {
      id: "supply",
      disclosure: "essential",
      title: () => t("form.fluid.supply"),
      fields: [
        supply({
          id: "product",
          label: () => t("form.fluid.product"),
          control: productName(() => t("form.fluid.productNone")),
          fromModel: (b) => b.spec.product,
          toCommand: (product, b) => patched(b, { product }),
        }),
      ],
    },
    rateLimit(supply, "rate", "more"),
  ],
  bulkDrain: [rateLimit(drain, "rate", "essential")],
  tank: [
    {
      id: "tank",
      disclosure: "essential",
      title: () => t("form.tank.contents"),
      fields: [
        tank({
          id: "capacity",
          label: () => t("form.tank.capacity"),
          assumption: "capacity",
          control: amount(),
          fromModel: (b) => b.spec.capacity,
          toCommand: (capacity, b) => patched(b, { capacity }),
        }),
        tank({
          id: "initial",
          label: () => t("form.tank.initial"),
          control: level(),
          fromModel: (b) => b.spec.initial ?? { value: 0, unit: b.spec.capacity.unit },
          toCommand: (initial, b) =>
            patched(b, { initial: initial.value > 0 ? initial : undefined }),
        }),
        tank({
          id: "product",
          label: () => t("form.fluid.product"),
          hint: () => t("form.tank.productHint"),
          control: productName(() => t("form.fluid.productNone")),
          fromModel: (b) => b.spec.product ?? "",
          toCommand: (product, b) => patched(b, { product: product === "" ? undefined : product }),
        }),
      ],
    },
    {
      id: "thresholds",
      disclosure: "more",
      title: () => t("form.tank.thresholds"),
      summary: (b) => t("form.tank.thresholdCount", { count: b.spec.thresholds.length }),
      fields: [
        tank({
          id: "thresholds",
          label: () => t("form.tank.thresholds"),
          control: {
            render: () => null,
            display: (value: readonly TankThreshold[], doc) =>
              value.length === 0
                ? t("form.tank.noThresholds")
                : value.map((th) => thresholdText(th, doc)).join("; "),
          },
          fromModel: (b) => b.spec.thresholds,
          readOnly: byModel,
        }),
      ],
    },
  ],
  pipe: [
    {
      id: "flow",
      disclosure: "essential",
      title: () => t("form.fluid.flow"),
      fields: conduitFields(pipe),
    },
    {
      id: "line",
      disclosure: "more",
      title: () => t("form.pipe.line"),
      toggle: {
        fromModel: (b) => b.spec.line !== undefined,
        off: () => t("form.pipe.lineOff"),
        toCommand: (on, b) => patched(b, { line: on ? DEFAULT_LINE : undefined }),
      },
      fields: [
        pipe({
          id: "line.volume",
          label: () => t("form.pipe.volume"),
          visible: (b) => b.spec.line !== undefined,
          control: amount(),
          fromModel: (b) => b.spec.line?.volume ?? DEFAULT_LINE.volume,
          toCommand: (volume, b) =>
            patched(b, { line: { ...(b.spec.line ?? DEFAULT_LINE), volume } }),
        }),
        pipe({
          id: "line.product",
          label: () => t("form.pipe.lineProduct"),
          visible: (b) => b.spec.line !== undefined,
          control: productName(() => t("form.fluid.productNone")),
          fromModel: (b) => b.spec.line?.product ?? DEFAULT_LINE.product,
          toCommand: (product, b) =>
            patched(b, { line: { ...(b.spec.line ?? DEFAULT_LINE), product } }),
        }),
      ],
    },
  ],
  valve: [
    {
      id: "flow",
      disclosure: "essential",
      title: () => t("form.fluid.flow"),
      fields: conduitFields(valve),
    },
    {
      id: "opening",
      disclosure: "essential",
      title: () => t("form.valve.control"),
      fields: [
        valve({
          id: "control.kind",
          label: () => t("form.valve.setBy"),
          control: choice(
            [
              { value: "fixed", label: () => t("form.valve.fixed") },
              { value: "expression", label: () => t("form.valve.expression") },
            ],
            "segmented",
          ),
          fromModel: (b) => b.spec.control.kind,
          toCommand: (kind, b) =>
            patched(b, {
              control: kind === "fixed" ? { kind, opening: 1 } : { kind, expr: "1" },
            }),
        }),
        valve({
          id: "control.opening",
          label: () => t("form.valve.opening"),
          hint: () => t("form.valve.openingHint"),
          visible: (b) => b.spec.control.kind === "fixed",
          control: number(OPENING, { step: 0.1 }),
          fromModel: (b) => (b.spec.control.kind === "fixed" ? b.spec.control.opening : 1),
          toCommand: (opening, b) => patched(b, { control: { kind: "fixed", opening } }),
        }),
        valve({
          id: "control.expr",
          label: () => t("form.valve.opening"),
          visible: (b) => b.spec.control.kind === "expression",
          control: openingExpression(),
          fromModel: (b) => (b.spec.control.kind === "expression" ? b.spec.control.expr : ""),
          toCommand: (expr, b) => patched(b, { control: { kind: "expression", expr } }),
        }),
      ],
    },
  ],
  blender: [
    {
      id: "blend",
      disclosure: "essential",
      title: () => t("form.blender.blend"),
      fields: [
        blender({
          id: "product",
          label: () => t("form.fluid.product"),
          control: productName(() => t("form.fluid.productNone")),
          fromModel: (b) => b.spec.product,
          toCommand: (product, b) => patched(b, { product }),
        }),
        blender({
          id: "recipe",
          label: () => t("form.blender.recipe"),
          control: {
            render: () => null,
            display: (value: BlockOfKind<"blender">["spec"]["recipe"], doc) =>
              value
                .map((r) =>
                  t("form.blender.part", {
                    parts: r.parts,
                    input: doc.blocks[r.input]?.name ?? r.input,
                  }),
                )
                .join(", "),
          },
          fromModel: (b) => b.spec.recipe,
          readOnly: byModel,
        }),
      ],
    },
    rateLimit(blender, "maxRate", "more"),
  ],
  filler: [
    {
      id: "fill",
      disclosure: "essential",
      title: () => t("form.filler.fill"),
      fields: [
        filler({
          id: "amount",
          label: () => t("form.filler.amount"),
          assumption: "amount",
          control: amount(),
          fromModel: (b) => b.spec.amount,
          toCommand: (a, b) => patched(b, { amount: a }),
        }),
        filler({
          id: "rate",
          label: () => t("form.filler.rate"),
          assumption: "rate",
          control: rate(),
          fromModel: (b) => b.spec.rate,
          toCommand: (r, b) => patched(b, { rate: r }),
        }),
      ],
    },
  ],
  discharger: [
    {
      id: "discharge",
      disclosure: "essential",
      title: () => t("form.discharger.discharge"),
      fields: [
        discharger({
          id: "amount",
          label: () => t("form.discharger.amount"),
          visible: (b) => b.spec.amount.kind === "fixed",
          control: amount(),
          fromModel: (b) =>
            b.spec.amount.kind === "fixed"
              ? b.spec.amount.amount
              : ({ value: 1, unit: "L" } as const),
          toCommand: (a, b) => patched(b, { amount: { kind: "fixed", amount: a } }),
        }),
        discharger({
          id: "amount.attribute",
          label: () => t("form.discharger.amount"),
          visible: (b) => b.spec.amount.kind === "attribute",
          control: {
            render: () => null,
            display: (value: string) => value,
          },
          fromModel: (b) =>
            b.spec.amount.kind === "attribute"
              ? t("form.discharger.fromAttribute", {
                  attribute: b.spec.amount.attribute,
                  unit: b.spec.amount.unit,
                })
              : "",
          readOnly: byModel,
        }),
        discharger({
          id: "rate",
          label: () => t("form.filler.rate"),
          assumption: "rate",
          control: rate(),
          fromModel: (b) => b.spec.rate,
          toCommand: (r, b) => patched(b, { rate: r }),
        }),
        discharger({
          id: "product",
          label: () => t("form.fluid.product"),
          control: productName(() => t("form.fluid.productNone")),
          fromModel: (b) => b.spec.product,
          toCommand: (product, b) => patched(b, { product }),
        }),
      ],
    },
  ],
};
