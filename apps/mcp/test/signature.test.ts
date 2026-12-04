import { describe, expect, it } from "vitest";
import { signature } from "../src/signature.ts";

describe("signature", () => {
  it("lists fields with ? for optional ones and short types", () => {
    expect(
      signature({
        type: "object",
        properties: {
          jobId: { type: "string" },
          count: { type: "integer", default: 1 },
          mode: { enum: ["batch", "interactive"] },
          ops: { type: "array", items: { oneOf: [{ type: "object" }, { type: "object" }] } },
          seeds: { type: "array", items: { type: "number" } },
          wait: { type: "boolean" },
        },
        required: ["jobId", "ops"],
      }),
    ).toBe(
      '{jobId: string, count?: integer, mode?: "batch"|"interactive", ops: object[], seeds?: number[], wait?: boolean}',
    );
  });

  it("collapses long enums and nested unions", () => {
    expect(
      signature({
        type: "object",
        properties: {
          kind: { enum: ["a", "b", "c", "d", "e", "f"] },
          when: { anyOf: [{ type: "string" }, { type: "null" }] },
        },
      }),
    ).toBe('{kind?: "a"|"b"|"c"|"d"|…, when?: string|null}');
  });

  it("is {} for a command without input", () => {
    expect(signature({ type: "object", properties: {} })).toBe("{}");
  });
});
