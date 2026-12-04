import type { ProjectInput } from "@torvel/contracts";
import { chain, constant, project, seconds, unbounded } from "../dsl.ts";
import type { ReferenceFixture } from "../types.ts";

// Expressions in Assign values, router conditions and Service times (docs/expressions.md),
// with tables read by lookup. Each fixture's trace is worked out by hand in its comment.

type ModelInput = NonNullable<ProjectInput["model"]>;

const TRACE = { kind: "bounded", maxEntries: 1000 } as const;

const ORDERED: ModelInput["entityTypes"] = [
  {
    id: "order",
    name: "Order",
    attributes: {
      sku: { type: "string", default: "" },
      qty: { type: "number", default: 0 },
      minutes: { type: "number", default: 0 },
    },
  },
];

/** Unit times per SKU, as a table: "a" 2 s per unit, "b" 3 s per unit. */
const PER_UNIT: NonNullable<ModelInput["tables"]>[number] = {
  id: "per_unit",
  name: "Time per unit",
  columns: [
    { name: "sku", type: "string" },
    { name: "each", type: "duration", unit: "s" },
  ],
  rows: [
    ["a", 2],
    ["b", 3],
  ],
};

/**
 * Source "sa" makes SKU "a", qty 2 at 0 and 10 s; source "sb" makes SKU "b", qty 3 at 5 and
 * 15 s (ids by creation time: a0 = 0, b0 = 1, a1 = 2, b1 = 3). The Service time is
 * `qty * lookup("per_unit", "sku", sku, "each")`: 4 s for "a", 9 s for "b". One server:
 * a0 0-4, b0 5-14, a1 14-18 (waited 4 s), b1 18-27 (waited 3 s). The router sends orders
 * with `sku = "b" and qty >= 3` to Big, the rest to Small: b0 and b1 to Big.
 */
export const lookupServiceTime: ReferenceFixture = {
  id: "expression-service-time",
  title: "A Service time computed from attributes and a table lookup",
  kind: "deterministic",
  project: project(
    "expression service time",
    {
      entityTypes: ORDERED,
      tables: [PER_UNIT],
      objects: [
        {
          kind: "source",
          id: "sa",
          name: "A orders",
          entityType: "order",
          interarrival: constant(10),
          maxArrivals: 2,
          assign: [
            { attribute: "sku", value: { kind: "fixed", value: "a" } },
            { attribute: "qty", value: { kind: "fixed", value: 2 } },
          ],
        },
        {
          kind: "source",
          id: "sb",
          name: "B orders",
          entityType: "order",
          interarrival: constant(10),
          startAt: seconds(5),
          maxArrivals: 2,
          assign: [
            { attribute: "sku", value: { kind: "fixed", value: "b" } },
            { attribute: "qty", value: { kind: "fixed", value: 3 } },
          ],
        },
        { kind: "queue", id: "q", name: "Queue", capacity: unbounded },
        {
          kind: "processor",
          id: "pack",
          name: "Pack",
          processTime: {
            kind: "expression",
            expr: 'qty * lookup("per_unit", "sku", sku, "each")',
            unit: "s",
          },
        },
        {
          kind: "router",
          id: "size",
          name: "Size",
          rule: {
            kind: "condition",
            cases: [{ when: 'sku = "b" and qty >= 3', to: "big" }],
            default: "small",
          },
        },
        { kind: "sink", id: "big", name: "Big" },
        { kind: "sink", id: "small", name: "Small" },
      ],
      connections: [
        ...chain("sa", "q", "pack", "size", "small"),
        { id: "c_sb_q", from: "sb", to: "q" },
        { id: "c_size_big", from: "size", to: "big" },
      ],
    },
    { horizon: seconds(40), trace: TRACE },
  ),
  expected: {
    completions: 4,
    meanQueueWaitSeconds: 7 / 4,
    objects: { big: { entered: 2 }, small: { entered: 2 } },
    trace: {
      kinds: ["start"],
      rows: [
        [0, "start", "pack", 0],
        [5000, "start", "pack", 1],
        [14000, "start", "pack", 2],
        [18000, "start", "pack", 3],
      ],
    },
  },
};

/**
 * Parts arrive every 2 s from 0 with weight 4. An Assign sets `minutes = weight * 1.5 + 1`
 * (7), then a Delay holds each for `minutes * 1 s / 7 * 3` = 3 s, a duration expression in a
 * field whose unit is minutes (a duration ignores the unit). Each part completes 3 s after it
 * arrives: at 3, 5, 7 and 9 s by the horizon of 10 s (the fifth, at 11 s, after it).
 */
export const assignedDelay: ReferenceFixture = {
  id: "expression-assigned-delay",
  title: "An Assign computes an attribute a Delay's time reads",
  kind: "deterministic",
  project: project(
    "expression assigned delay",
    {
      entityTypes: [
        {
          id: "order",
          name: "Order",
          attributes: {
            weight: { type: "number", default: 4 },
            minutes: { type: "number", default: 0 },
          },
        },
      ],
      objects: [
        {
          kind: "source",
          id: "src",
          name: "Source",
          entityType: "order",
          interarrival: constant(2),
        },
        {
          kind: "assign",
          id: "calc",
          name: "Calc",
          assign: [
            { attribute: "minutes", value: { kind: "expression", expr: "weight * 1.5 + 1" } },
          ],
        },
        {
          kind: "delay",
          id: "hold",
          name: "Hold",
          duration: { kind: "expression", expr: "minutes * 1 s / 7 * 3", unit: "min" },
          capacity: unbounded,
        },
        { kind: "sink", id: "exit", name: "Exit" },
      ],
      connections: chain("src", "calc", "hold", "exit"),
    },
    { horizon: seconds(10), trace: TRACE },
  ),
  expected: {
    completions: 4,
    trace: {
      kinds: ["complete"],
      rows: [
        [3000, "complete", "exit", 0],
        [5000, "complete", "exit", 1],
        [7000, "complete", "exit", 2],
        [9000, "complete", "exit", 3],
      ],
    },
  },
};
