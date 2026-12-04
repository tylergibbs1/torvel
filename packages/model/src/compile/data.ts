import { type Cell, type Column, MS_PER_TIME_UNIT, type Table } from "@torvel/contracts";
import { durationTicks } from "../ticks.ts";
import { type FamilyFlowObject, must, type NodeCompilers } from "./context.ts";

// Compiles the data family (packages/contracts/src/objects/data.ts) to engine nodes.

const columnOf = (table: Table, name: string): { index: number; column: Column } => {
  const index = table.columns.findIndex((c) => c.name === name);
  return { index, column: must(table.columns[index], `${table.id}.${name}`) };
};

/** A duration column's cells in ticks, exact to the millisecond. */
const ticksOf = (table: Table, name: string): number[] => {
  const { index, column } = columnOf(table, name);
  const unit = column.type === "duration" ? column.unit : "ms";
  return table.rows.map((r) =>
    must(durationTicks({ value: r[index] as number, unit }), `${table.id}.${name}`),
  );
};

export const DATA_COMPILERS: NodeCompilers<FamilyFlowObject<"data">> = {
  tableSource: (o, cx) => {
    const a = o.arrivals;
    const table = must(
      cx.model.tables?.find((t) => t.id === a.table),
      `${o.id} table ${a.table}`,
    );
    const type = cx.type(o.entityType);
    const base = { kind: "tableSource", id: o.id, next: cx.next(o), entityType: type } as const;
    if (a.kind === "trace") {
      const columns = a.assign.map((s) => columnOf(table, s.column).index);
      return {
        ...base,
        arrivals: {
          kind: "trace",
          times: ticksOf(table, a.at),
          attributes: a.assign.map((s) =>
            must(cx.attrIndex(type, s.attribute), `${o.id} attribute ${s.attribute}`),
          ),
          values: table.rows.map((r) => columns.map((c) => r[c] as Cell)),
        },
      };
    }
    const rate = columnOf(table, a.rate).index;
    const perTick = MS_PER_TIME_UNIT[a.per];
    return {
      ...base,
      arrivals: {
        kind: "rate",
        starts: ticksOf(table, a.from),
        rates: table.rows.map((r) => (r[rate] as number) / perTick),
        cycle: a.repeat === undefined ? null : must(durationTicks(a.repeat), `${o.id}.repeat`),
      },
    };
  },
};
