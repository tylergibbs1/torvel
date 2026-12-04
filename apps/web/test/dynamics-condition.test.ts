import { describe, expect, it } from "vitest";
import type { AgentType } from "../src/data/dynamics.ts";
import { checkCondition } from "../src/workspace/dynamics/fields.tsx";

const person: AgentType = {
  name: "Person",
  variables: { age: 30 },
  states: ["Well", "Sick"],
  initial: "Well",
  transitions: [],
};

const message = (text: string, optional = false) => {
  const r = checkCondition(text, person, optional);
  return r.ok ? null : r.message;
};

describe("condition field", () => {
  it("accepts a condition whose names the agent type has", () => {
    expect(message("age > 20 and neighbors(Sick) >= 1 and similar(age) > 0.5")).toBeNull();
  });

  it("names a variable or state the agent type lacks", () => {
    expect(message("height > 2")).toBe("Person has no variable called height");
    expect(message("similar(height) > 0")).toBe("Person has no variable called height");
    expect(message("neighbors(Dead) > 0")).toBe("Person has no state called Dead");
  });

  it("lets a guard be empty but not a condition", () => {
    expect(message("", true)).toBeNull();
    expect(message("")).toBe("Enter a condition such as infected > 0");
    expect(checkCondition("age > 1 and height > 2", person, false)).toMatchObject({ offset: 12 });
  });
});
