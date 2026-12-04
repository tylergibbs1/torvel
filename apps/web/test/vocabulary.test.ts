// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { OBJECT_KIND_LABELS } from "@torvel/contracts";
import { createElement } from "react";
import { describe, expect, it } from "vitest";
import { sampleDocument, sampleProject } from "../src/data/mock/sample-line.ts";
import { BLOCK_KINDS, BLOCK_LABEL } from "../src/data/types.ts";
import { en } from "../src/locales/en.gen.ts";
import { createModelStore, ModelStoreProvider } from "../src/state/model-store.ts";
import { type CommandSpec, useCommands } from "../src/workspace/commands.tsx";

// The block vocabulary is decided once, with a precedent per label, in @torvel/contracts
// (docs/CLEAN-ROOM.md "Vocabulary"). The catalog's block names must not drift from it.
describe("block vocabulary", () => {
  it.each(BLOCK_KINDS)("the %s catalog label is the contract label", (kind) => {
    expect(BLOCK_LABEL[kind]).toBe(OBJECT_KIND_LABELS[kind].label);
  });
});

// Toolbar commands carry help text (what it does, then when to use it) as `help.<command id>`,
// shown as the tooltip body. The type makes `help` required on a toolbar placement; this checks
// the catalog side: each toolbar command reads its own key, and no `help.*` key is orphaned.
describe("toolbar help", () => {
  const commands: readonly CommandSpec[] = (() => {
    const store = createModelStore({ project: sampleProject, document: sampleDocument() });
    const { result, unmount } = renderHook(() => useCommands(), {
      wrapper: ({ children }) => createElement(ModelStoreProvider, { store, children }),
    });
    unmount();
    return result.current;
  })();
  const toolbar = commands.filter((c) => c.toolbar !== undefined);
  const helpKeys = Object.keys(en).filter((k) => k.startsWith("help."));

  it("covers the toolbar", () => {
    expect(toolbar.map((c) => c.id)).toEqual(
      expect.arrayContaining(["run.toggle", "run.step", "run.stop", "view.commandPalette"]),
    );
  });

  it.each(toolbar.map((c) => [c.id, c] as const))("%s shows its own help text", (id, c) => {
    expect(c.toolbar?.help).toBe((en as Record<string, unknown>)[`help.${id}`]);
  });

  it("has no help text for commands that are not on the toolbar", () => {
    expect(helpKeys.filter((k) => !toolbar.some((c) => `help.${c.id}` === k))).toEqual([]);
  });
});
