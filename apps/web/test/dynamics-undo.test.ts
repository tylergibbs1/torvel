import { describe, expect, it, vi } from "vitest";
import { sampleDocument, sampleProject } from "../src/data/mock/sample-line.ts";
import { createModelStore } from "../src/state/model-store.ts";
import { applyDynamics } from "../src/workspace/dynamics/store.ts";
import { recordDynamicsStep, redoStep, undoStep } from "../src/workspace/dynamics/undo.ts";

/** A server whose dynamics document is just the set of edits in force. */
const server = vi.hoisted(() => {
  let revision = 0;
  const inForce = new Set<number>();
  /** What each transaction did: put an edit in force, or take it out. */
  const effects = new Map<number, { edit: number; added: boolean }>();
  return {
    inForce,
    apply: async () => {
      revision += 1;
      inForce.add(revision);
      effects.set(revision, { edit: revision, added: true });
      return { revision, issues: [] };
    },
    revert: async (target: number) => {
      const effect = effects.get(target);
      if (effect === undefined) throw new Error(`no transaction ${target}`);
      revision += 1;
      if (effect.added) inForce.delete(effect.edit);
      else inForce.add(effect.edit);
      effects.set(revision, { edit: effect.edit, added: !effect.added });
      return revision;
    },
    get: async () => ({ document: null, issues: [] }),
  };
});
vi.mock("../src/data/source.ts", () => ({
  source: { dynamics: server, subscribeRevision: () => () => {} },
  EDIT_ACCESS: { kind: "edit" },
}));

describe("dynamics undo", () => {
  it("undoes and redoes dynamics edits in order with model edits, on one stack", async () => {
    const doc = sampleDocument();
    const store = createModelStore({ project: sampleProject, document: doc });
    const toast = vi.fn();
    const blockId = Object.keys(doc.diagram)[0] ?? "";
    store.getState().rename(blockId, "First");
    const made = await applyDynamics([{ op: "set_couplings", couplings: [] }]);
    recordDynamicsStep(store, made ?? -1);
    store.getState().rename(blockId, "Second");
    const name = () => store.getState().history.present.blocks[blockId]?.name;

    await undoStep(store, toast);
    expect([name(), [...server.inForce]]).toEqual(["First", [made]]);
    await undoStep(store, toast);
    expect([name(), [...server.inForce]]).toEqual(["First", []]);
    await undoStep(store, toast);
    expect(name()).not.toBe("First");

    await redoStep(store, toast);
    expect([name(), [...server.inForce]]).toEqual(["First", []]);
    await redoStep(store, toast);
    expect([name(), [...server.inForce]]).toEqual(["First", [made]]);
    await redoStep(store, toast);
    expect(name()).toBe("Second");
    await undoStep(store, toast);
    await undoStep(store, toast);
    expect(server.inForce.size).toBe(0);
    expect(toast).not.toHaveBeenCalled();
  });
});
