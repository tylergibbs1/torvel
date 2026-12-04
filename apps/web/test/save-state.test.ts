import { type Cell, checkTransitions } from "@torvel/fixtures";
import { describe, expect, it } from "vitest";
import { sampleDocument, sampleProject } from "../src/data/mock/sample-line.ts";
import type { ModelDocument } from "../src/data/types.ts";
import { createModelStore } from "../src/state/model-store.ts";
import { nextSave, type SaveEvent, type SaveState } from "../src/state/save-state.ts";
import { documentState } from "../src/workspace/unsaved-guard.ts";

const a = sampleDocument();
const b = { ...a } as ModelDocument;

describe("save state machine", () => {
  it("answers every state × event pair", () => {
    const states = {
      idle: { kind: "idle", saved: a },
      saving: { kind: "saving", saved: null, writing: b },
    } as const satisfies { [K in SaveState["kind"]]: Extract<SaveState, { kind: K }> };
    const events = {
      start: { type: "start", document: a },
      done: { type: "done", document: b },
      failed: { type: "failed", document: b },
    } as const satisfies { [T in SaveEvent["type"]]: Extract<SaveEvent, { type: T }> };
    const expected: Record<
      SaveState["kind"],
      Record<SaveEvent["type"], Cell<SaveState["kind"]>>
    > = {
      idle: { start: "saving", done: "same", failed: "same" },
      saving: { start: "saving", done: "idle", failed: "idle" },
    };
    expect(checkTransitions({ transition: nextSave, states, events, expected })).toEqual([]);
  });

  it("marks saved only what was written, so a newer save keeps saving after an older one lands", () => {
    let s: SaveState = { kind: "idle", saved: null };
    s = nextSave(s, { type: "start", document: a });
    s = nextSave(s, { type: "start", document: b });
    s = nextSave(s, { type: "done", document: a });
    expect(s).toEqual({ kind: "saving", saved: a, writing: b });
    s = nextSave(s, { type: "done", document: b });
    expect(s).toEqual({ kind: "idle", saved: b });
  });
});

describe("saving while editing", () => {
  const store = () => createModelStore({ project: sampleProject, document: sampleDocument() });
  const edit = (s: ReturnType<typeof store>) => {
    const id = s.getState().history.present.order[0];
    if (id === undefined) throw new Error("sample has no blocks");
    s.getState().deleteObjects([id]);
  };

  it("keeps an edit made during the save unsaved, since the save did not write it", () => {
    const s = store();
    edit(s);
    const writing = s.getState().beginSave();
    edit(s); // lands while the save is on the wire
    s.getState().endSave(writing, { revision: 2 });
    expect(s.getState().project.revision).toBe(2);
    expect(documentState(s).status).toBe("unsaved");
  });

  it("is clean when nothing changed during the save, and unsaved again after a failed one", () => {
    const s = store();
    edit(s);
    const first = s.getState().beginSave();
    expect(documentState(s).status).toBe("saving");
    s.getState().endSave(first, { revision: 2 });
    expect(documentState(s).status).toBe("clean");
    edit(s);
    const second = s.getState().beginSave();
    s.getState().endSave(second, "failed");
    expect(documentState(s).status).toBe("unsaved");
  });

  it("reports saving (wait) while any save is in flight, even with newer edits", () => {
    const s = store();
    edit(s);
    s.getState().beginSave();
    edit(s);
    expect(documentState(s).status).toBe("saving");
  });
});
