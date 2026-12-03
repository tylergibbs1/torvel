import { describe, expect, it } from "vitest";
import { sampleDocument } from "../src/data/mock/sample-line.ts";
import { BLOCK_KINDS, type Block, objectId } from "../src/data/types.ts";
import { defaultBlock } from "../src/state/document-ops.ts";
import { applyPatch, FORMS, formFor } from "../src/workspace/properties/forms.tsx";

const doc = sampleDocument();
const samples: Block[] = [
  ...doc.order.flatMap((id) => (doc.blocks[id] ? [doc.blocks[id]] : [])),
  ...BLOCK_KINDS.map((k) => defaultBlock(k, objectId(`new_${k}`), k)),
];

describe("property forms", () => {
  it("has a form for every block kind", () => {
    for (const kind of BLOCK_KINDS) expect(FORMS[kind].length, kind).toBeGreaterThan(0);
  });

  it.each(samples.map((b) => [b.id, b] as const))(
    "%s: writing back a field's current value issues no command",
    (_, block) => {
      for (const section of formFor(block)) {
        for (const field of section.fields) {
          if (field.visible(block))
            expect(
              field.command(field.fromModel(block, doc), block, doc),
              `${block.kind}.${field.id}`,
            ).toBeNull();
        }
      }
    },
  );

  it("builds a block.update command whose patch applies the new value", () => {
    const block = doc.order
      .map((id) => doc.blocks[id])
      .find((b) => b?.kind === "processor" && b.downtime !== null);
    if (block?.kind !== "processor") throw new Error("sample has no processor with downtime");
    const field = formFor(block)
      .flatMap((s) => s.fields)
      .find((f) => f.id === "downtime.enabled");
    const command = field?.command(false, block, doc);
    expect(command).toMatchObject({ command: "block.update", object: block.id, kind: "processor" });
    if (!command) throw new Error("no command");
    const next = applyPatch(block, command.patch);
    expect(next.downtime).toBeNull();
    expect(field?.fromModel(next, doc)).toBe(false);
  });
});
