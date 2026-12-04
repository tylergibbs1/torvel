import { describe, expect, it } from "vitest";
import { COMMAND_IDS, keyScopeOf } from "../src/workspace/command-ids.ts";
import { commandForKey, KEYMAPS, parseKeymap } from "../src/workspace/keymap.ts";

describe("scoped keys (UI-ARCHITECTURE §9)", () => {
  it("lets the timeline reuse a workspace key, and resolves it by focus", () => {
    const keymap = parseKeymap({
      "edit.undo": "Mod+Z",
      "edit.delete": "Delete",
      "edit.deselect": "Escape",
      "project.save": "Mod+S",
      "view.labels": "L",
      "timeline.playForward": "L",
    });
    expect(commandForKey(keymap, "L", ["workspace"])).toBe("view.labels");
    expect(commandForKey(keymap, "L", ["timeline", "workspace"])).toBe("timeline.playForward");
  });

  it("still refuses one key on two commands of the same scope", () => {
    expect(() =>
      parseKeymap({
        "edit.undo": "Mod+Z",
        "edit.delete": "Delete",
        "edit.deselect": "Escape",
        "project.save": "Mod+S",
        "timeline.pause": "K",
        "timeline.playForward": "K",
      }),
    ).toThrow(/bound to both/);
  });

  it("never lets a scope take a reserved key", () => {
    expect(() =>
      parseKeymap({
        "edit.undo": "Mod+Z",
        "edit.delete": "Delete",
        "edit.deselect": "Escape",
        "project.save": "Mod+S",
        "timeline.pause": "Escape",
      }),
    ).toThrow(/reserved/);
  });

  it("binds Space, J/K/L and the arrows to the timeline in both profiles, never globally", () => {
    for (const keymap of Object.values(KEYMAPS)) {
      for (const [key, id] of [
        ["Space", "timeline.playPause"],
        ["J", "timeline.playReverse"],
        ["K", "timeline.pause"],
        ["L", "timeline.playForward"],
        ["ArrowLeft", "timeline.stepBack"],
        ["ArrowRight", "timeline.stepForward"],
      ] as const) {
        expect(commandForKey(keymap, key, ["timeline", "workspace"])).toBe(id);
        expect(commandForKey(keymap, key, ["workspace"])).not.toBe(id);
      }
    }
  });

  it("derives every command's scope from its id", () => {
    for (const id of COMMAND_IDS)
      expect(keyScopeOf(id)).toBe(id.startsWith("timeline.") ? "timeline" : "workspace");
  });
});
