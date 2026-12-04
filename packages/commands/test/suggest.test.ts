import { describe, expect, it } from "vitest";
import { closest } from "../src/suggest.ts";
import { AGENT, err, ok, session } from "./helpers.ts";

describe("closest", () => {
  it("ignores case and treats _ - . as the same separator", () => {
    const names = ["model.inspect", "model.get_object", "results.get"];
    expect(closest("MODEL_INSPECT", names)).toBe("model.inspect");
    expect(closest("model-get-object", names)).toBe("model.get_object");
    expect(closest("model.inspct", names)).toBe("model.inspect");
  });

  it("suggests nothing when no name is near", () => {
    expect(closest("frobnicate", ["model.inspect", "results.get"])).toBeNull();
  });
});

describe("errors name the closest valid name", () => {
  it.each([
    ["model.inspct", "model.inspect"],
    ["MODEL_INSPECT", "model.inspect"],
    ["model-inspect", "model.inspect"],
  ])("unknown command %s suggests %s", async (typo, expected) => {
    const s = session();
    const e = await err(s, typo, {}, AGENT);
    expect(e.code).toBe("unknown_command");
    expect(e.message).toContain(`Closest: ${expected}.`);
  });

  it("explains that parameters do not go in the command id", async () => {
    const s = session();
    const e = await err(s, "model.inspect {}", {}, AGENT);
    expect(e.code).toBe("unknown_command");
    expect(e.message).toContain("Closest: model.inspect.");
    expect(e.message).toContain("Command ids have no parameters");
  });

  it("suggests the closest object kind in model.inspect and model.apply", async () => {
    const s = session();
    await ok(s, "sample.open", { name: "production-line" });
    const inspect = await err(s, "model.inspect", { kind: "Servce" }, AGENT);
    expect(inspect.message).toContain("Closest: Service");
    const apply = await err(
      s,
      "model.apply",
      {
        expectedRevision: s.revision,
        ops: [{ op: "add_object", object: { id: "p_new", name: "New", kind: "Servce" } }],
      },
      AGENT,
    );
    expect(apply.code).toBe("invalid_input");
    expect(apply.message).toContain("Closest: Service");
  });

  it("suggests the closest field for an unknown key", async () => {
    const s = session();
    await ok(s, "sample.open", { name: "production-line" });
    const e = await err(
      s,
      "model.apply",
      {
        expectedRevision: s.revision,
        ops: [{ op: "set_parameter", objectID: "proc_cutting", path: ["capacity"], value: 2 }],
      },
      AGENT,
    );
    expect(e.code).toBe("invalid_input");
    expect(e.message).toContain('"objectID"');
    expect(e.message).toContain("Closest: objectId");
  });
});
