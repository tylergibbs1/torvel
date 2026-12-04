import type { ProjectInput } from "@torvel/contracts";
import { project, seconds } from "../dsl.ts";
import { AGREED_TOLERANCE } from "../oracle/equivalence.ts";
import type { ReferenceFixture } from "../types.ts";
import { closedForm } from "./checks.ts";

// Arrivals read from tables (the data family, packages/contracts/src/objects/data.ts).

type ModelInput = NonNullable<ProjectInput["model"]>;

const ORDER: ModelInput["entityTypes"] = [
  { id: "order", name: "Order", attributes: { sku: { type: "string", default: "" } } },
];

/**
 * A recorded trace: orders at 0.001, 1.234, 1.234, 2.5 and 7.777 s with SKUs a, b, a, b, b.
 * Each arrives at its row's time to the millisecond (two in the same millisecond, in row
 * order) and carries its row's SKU, which a router reads: three to B, two to A.
 */
export const traceArrivals: ReferenceFixture = {
  id: "trace-arrivals",
  title: "Trace-driven arrivals are exact to the millisecond",
  kind: "deterministic",
  project: project(
    "trace arrivals",
    {
      entityTypes: ORDER,
      tables: [
        {
          id: "orders",
          name: "Orders",
          columns: [
            { name: "time", type: "duration", unit: "s" },
            { name: "sku", type: "string" },
          ],
          rows: [
            [0.001, "a"],
            [1.234, "b"],
            [1.234, "a"],
            [2.5, "b"],
            [7.777, "b"],
          ],
        },
      ],
      objects: [
        {
          kind: "tableSource",
          id: "src",
          name: "Orders",
          entityType: "order",
          arrivals: {
            kind: "trace",
            table: "orders",
            at: "time",
            assign: [{ attribute: "sku", column: "sku" }],
          },
        },
        {
          kind: "router",
          id: "by_sku",
          name: "By SKU",
          rule: { kind: "condition", cases: [{ when: 'sku = "b"', to: "b" }], default: "a" },
        },
        { kind: "sink", id: "a", name: "A" },
        { kind: "sink", id: "b", name: "B" },
      ],
      connections: [
        { id: "c1", from: "src", to: "by_sku" },
        { id: "c2", from: "by_sku", to: "b" },
        { id: "c3", from: "by_sku", to: "a" },
      ],
    },
    { horizon: seconds(10), trace: { kind: "bounded", maxEntries: 1000 } },
  ),
  expected: {
    arrivals: 5,
    completions: 5,
    objects: { a: { entered: 2 }, b: { entered: 3 } },
    trace: {
      kinds: ["arrive"],
      rows: [
        [1, "arrive", "src", 0],
        [1234, "arrive", "src", 1],
        [1234, "arrive", "src", 2],
        [2500, "arrive", "src", 3],
        [7777, "arrive", "src", 4],
      ],
    },
  },
};

/**
 * A rate that changes within the hour: 60 per hour for the first half hour, 240 per hour for
 * the second, repeating. The expected count in any whole hour is the integrated rate,
 * 0.5 × 60 + 0.5 × 240 = 150, so throughput into a sink is 150 per hour. 20 replications of
 * 200 h.
 */
export const nhppRateTable: ReferenceFixture = {
  id: "nhpp-rate-table",
  title: "Arrivals from a rate table match the integrated rate",
  kind: "analytic",
  project: project(
    "nhpp rate table",
    {
      entityTypes: [{ id: "order", name: "Order" }],
      tables: [
        {
          id: "rates",
          name: "Hourly rates",
          columns: [
            { name: "from", type: "duration", unit: "min" },
            { name: "per_hour", type: "number" },
          ],
          rows: [
            [0, 60],
            [30, 240],
          ],
        },
      ],
      objects: [
        {
          kind: "tableSource",
          id: "src",
          name: "Orders",
          entityType: "order",
          arrivals: {
            kind: "rate",
            table: "rates",
            from: "from",
            rate: "per_hour",
            per: "h",
            repeat: { value: 1, unit: "h" },
          },
        },
        { kind: "sink", id: "exit", name: "Exit" },
      ],
      connections: [{ id: "c1", from: "src", to: "exit" }],
    },
    {
      horizon: { value: 200, unit: "h" },
      replications: 20,
      seedPolicy: { kind: "sequential", baseSeed: 1979 },
    },
  ),
  expected: {
    checks: [closedForm({ kind: "throughputPerHour" }, 150, AGREED_TOLERANCE.rate)],
  },
};
