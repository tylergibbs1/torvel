import type { AttributeValue } from "@torvel/contracts";
import type { Forwarding, NodeBase, NodeBuilders } from "../build.ts";
import { TableSourceNode } from "./table-source.ts";

// The data family's engine nodes (packages/contracts/src/objects/data.ts).

/**
 * - `trace`: arrival `i` at tick `times[i]` (non-decreasing), setting `attributes[j]` to
 *   `values[i][j]`.
 * - `rate`: a nonhomogeneous Poisson process, rate `rates[k]` per tick from tick `starts[k]`
 *   (`starts[0]` = 0, increasing) to the next start; the pattern restarts every `cycle` ticks,
 *   or the last rate holds when `cycle` is null.
 */
export type EngineTableArrivals =
  | {
      readonly kind: "trace";
      readonly times: readonly number[];
      readonly attributes: readonly number[];
      readonly values: readonly (readonly AttributeValue[])[];
    }
  | {
      readonly kind: "rate";
      readonly starts: readonly number[];
      readonly rates: readonly number[];
      readonly cycle: number | null;
    };

export type DataNode = NodeBase<"tableSource"> &
  Forwarding & { readonly entityType: number; readonly arrivals: EngineTableArrivals };

export const DATA_NODES: NodeBuilders<DataNode> = {
  tableSource: (n, b) => new TableSourceNode(b.ctx, n),
};
