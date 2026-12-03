import { describe, expect, it } from "vitest";
import { SAMPLE_IDS, sampleDocument, sampleProject } from "../src/data/mock/sample-line.ts";
import { parameterValue } from "../src/data/parameter-value.ts";
import type { Block, ModelDocument } from "../src/data/types.ts";
import { parameterRows } from "../src/workspace/experiments/parameter-rows.ts";

const reader = (doc: ModelDocument) => (o: string, p: string) => parameterValue(doc, o, p);

const withBlock = (doc: ModelDocument, block: Block): ModelDocument => ({
  ...doc,
  blocks: { ...doc.blocks, [block.id]: block },
});

describe("Experiments parameter table", () => {
  it("shows the baseline the model has now, not the value it had when the project loaded", () => {
    const doc = sampleDocument();
    const buffer = doc.blocks[SAMPLE_IDS.buffer];
    const assembly = doc.blocks[SAMPLE_IDS.assembly];
    if (buffer?.kind !== "queue" || assembly?.kind !== "processor")
      throw new Error("sample changed");
    const edited = withBlock(
      withBlock(doc, { ...buffer, capacity: { kind: "finite", value: 12 } }),
      {
        ...assembly,
        servers: 4,
      },
    );

    const rows = parameterRows(sampleProject.scenarios, reader(edited));
    const baselineOf = (object: string, parameter: string) =>
      rows.find((r) => r.object === object && r.parameter === parameter)?.baseline;

    expect(baselineOf(SAMPLE_IDS.buffer, "capacity")).toBe("12");
    expect(baselineOf(SAMPLE_IDS.assembly, "servers")).toBe("4");
    expect(baselineOf(SAMPLE_IDS.operators, "capacity")).toBe("2");
  });

  it("reads overrides named by the model's field names (server projects) from the editor's fields", () => {
    const rows = parameterRows(
      [
        {
          id: "s",
          name: "S",
          overrides: [{ object: SAMPLE_IDS.assembly, parameter: "capacity", value: "3" }],
        },
      ],
      reader(sampleDocument()),
    );
    expect(rows[0]?.baseline).toBe("2");
  });

  it("lists each scenario's override and null where it keeps the baseline", () => {
    const rows = parameterRows(sampleProject.scenarios, reader(sampleDocument()));
    const buffer = rows.find((r) => r.object === SAMPLE_IDS.buffer);
    expect(buffer?.values).toEqual([null, null, "16"]);
  });
});
