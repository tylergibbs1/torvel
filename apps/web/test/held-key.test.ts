import { describe, expect, it } from "vitest";
import { watchHeldKey } from "../src/workspace/canvas/held-key.ts";

const key = (type: "keydown" | "keyup", code: string) => Object.assign(new Event(type), { code });

function watch() {
  const target = new EventTarget();
  const seen: boolean[] = [];
  const stop = watchHeldKey("Space", (held) => seen.push(held), target);
  return { target, seen, stop };
}

describe("held key", () => {
  it("reports a press and a release once each, ignoring auto-repeat and other keys", () => {
    const { target, seen } = watch();
    target.dispatchEvent(key("keydown", "Space"));
    target.dispatchEvent(key("keydown", "Space"));
    target.dispatchEvent(key("keydown", "KeyA"));
    target.dispatchEvent(key("keyup", "Space"));
    expect(seen).toEqual([true, false]);
  });

  it("counts the key as released when the window loses focus while it is down", () => {
    // Regression: Space held while switching apps never got its keyup, so every later left
    // press in the 3D view panned instead of selecting.
    const { target, seen } = watch();
    target.dispatchEvent(key("keydown", "Space"));
    target.dispatchEvent(new Event("blur"));
    expect(seen).toEqual([true, false]);
  });

  it("stops listening when stopped", () => {
    const { target, seen, stop } = watch();
    stop();
    target.dispatchEvent(key("keydown", "Space"));
    expect(seen).toEqual([]);
  });
});
