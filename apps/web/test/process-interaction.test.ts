import { describe, expect, it } from "vitest";
import { en } from "../src/locales/en.gen.ts";
import { t } from "../src/locales/t.ts";
import { GESTURE_KEY_VARS, GESTURE_KEYS, keyCap } from "../src/workspace/canvas/gesture-keys.ts";
import {
  IDLE,
  type Interaction,
  type InteractionEvent,
  nextInteraction,
} from "../src/workspace/canvas/interaction-state.ts";
import { overlayPolicy } from "../src/workspace/canvas/overlay-policy.ts";
import { toolHint } from "../src/workspace/canvas/tool-hint.ts";
import { flowEvents } from "../src/workspace/process/flow-interaction.ts";

const run = (events: readonly InteractionEvent[], from: Interaction = IDLE) =>
  events.reduce(nextInteraction, from);
const at = { x: 10, y: 20 };

describe("Process follows the canvas interaction state and overlay policy", () => {
  it("fades the dock, legend and minimap while a block is dragged, and restores them on drop", () => {
    const dragging = run(flowEvents.nodeDragStart("a", ["a", "b"], at));
    expect(dragging).toEqual({ kind: "moving", ids: ["a", "b"] });
    expect(overlayPolicy(dragging).chrome).toBe("faded");
    const dropped = run(flowEvents.nodeDragStop(), dragging);
    expect(overlayPolicy(dropped).chrome).toBe("shown");
  });

  it("fades chrome during a box selection and a pan", () => {
    expect(overlayPolicy(run(flowEvents.selectionStart(at))).chrome).toBe("faded");
    expect(overlayPolicy(run(flowEvents.paneMoveStart())).chrome).toBe("faded");
    expect(run(flowEvents.paneMoveEnd(), run(flowEvents.paneMoveStart()))).toBe(IDLE);
  });

  it("has a connecting state that keeps ports pickable and ends idle", () => {
    const connecting = run(flowEvents.connectStart("src"));
    expect(connecting).toEqual({ kind: "connecting", from: "src" });
    const policy = overlayPolicy(connecting);
    expect(policy.chrome).toBe("faded");
    expect(policy.pickable).toBe(true);
    expect(run(flowEvents.connectEnd(), connecting)).toBe(IDLE);
  });

  it("does not let a hover interrupt a drag", () => {
    const dragging = run(flowEvents.nodeDragStart("a", ["a"], at));
    expect(run(flowEvents.nodeEnter("b"), dragging)).toBe(dragging);
  });
});

describe("tool hint", () => {
  it("says how to finish or leave the current drag, and nothing at rest", () => {
    expect(toolHint("process", IDLE)).toBeNull();
    expect(toolHint("process", run(flowEvents.connectStart("src")))).toBe("hint.connecting");
    expect(toolHint("process", run(flowEvents.nodeDragStart("a", ["a"], at)))).toBe("hint.move");
    expect(toolHint("plan", { kind: "transforming", id: "a", mode: "rotate" })).toBe("hint.rotate");
    expect(toolHint("process", run(flowEvents.paneMoveStart()))).toBeNull();
  });
});

describe("gesture key names in copy", () => {
  // Every gesture answers to the same keys (canvas/gesture-keys.ts). Copy names them through
  // placeholders, so a hint cannot promise Shift where the gesture listens for Alt.
  it("never spells a gesture key literally in hints, chips or handle tips", () => {
    const gestureCopy = Object.entries(en).filter(
      ([k]) =>
        k.startsWith("hint.") ||
        k.endsWith("Handle") ||
        k === "spatial.snapHint" ||
        k === "spatial.rotateHint" ||
        k === "canvas.snapGridHint",
    );
    expect(gestureCopy.length).toBeGreaterThan(5);
    for (const [k, v] of gestureCopy)
      expect(String(v), k).not.toMatch(/\b(Shift|Alt|Option|Esc|Escape)\b/);
  });

  it("fills hint placeholders from the gesture key table", () => {
    expect(t("hint.move", GESTURE_KEY_VARS)).toBe(
      `Release to drop · ${keyCap(GESTURE_KEYS.cancel)} to cancel`,
    );
    expect(t("spatial.snapHint", GESTURE_KEY_VARS)).toBe("Shift cycles · Alt frees");
  });
});
