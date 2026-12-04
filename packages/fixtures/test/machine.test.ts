import { describe, expect, it } from "vitest";
import { checkTransitions } from "../src/machine.ts";

type Light = { readonly kind: "off" } | { readonly kind: "on"; readonly level: number };
type Press = { readonly type: "toggle" } | { readonly type: "dim" };

const OFF: Light = { kind: "off" };
const light = (s: Light, e: Press): Light => {
  switch (e.type) {
    case "toggle":
      return s.kind === "off" ? { kind: "on", level: 1 } : OFF;
    case "dim":
      return s.kind === "on" ? { kind: "on", level: s.level / 2 } : s;
  }
};
const states = { off: OFF, on: { kind: "on", level: 1 } } as const;
const events = { toggle: { type: "toggle" }, dim: { type: "dim" } } as const;

describe("transition tables", () => {
  it("passes a machine that matches its table, telling an ignored event from a new state", () => {
    const expected = {
      off: { toggle: "on", dim: "same" },
      on: { toggle: "off", dim: "on" },
    } as const;
    expect(checkTransitions<Light, Press>({ transition: light, states, events, expected })).toEqual(
      [],
    );
  });

  it("names every cell that disagrees", () => {
    const expected = {
      off: { toggle: "on", dim: "same" },
      on: { toggle: "off", dim: "same" },
    } as const;
    expect(checkTransitions<Light, Press>({ transition: light, states, events, expected })).toEqual(
      [{ from: "on", event: "dim", expected: "same", actual: "on" }],
    );
  });
});
