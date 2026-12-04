import { type Cell, checkTransitions } from "@torvel/fixtures";
import { describe, expect, it } from "vitest";
import { type AutosaveEvent, type AutosaveState, nextAutosave } from "../src/recovery.ts";

type State = AutosaveState<string>;
type Event = AutosaveEvent<string>;
const events = {
  edit: { type: "edit", snapshot: "v2" },
  flush: { type: "flush" },
  discard: { type: "discard" },
} as const;

describe("autosave machine", () => {
  for (const stored of [false, true]) {
    it(`answers every state × event with ${stored ? "a" : "no"} copy on disk`, () => {
      const states = {
        idle: { kind: "idle", stored },
        scheduled: { kind: "scheduled", snapshot: "v1", stored },
      } as const;
      // Discarding an idle autosave with nothing on disk has nothing to do.
      const discard: Cell<State["kind"]> = stored ? "idle" : "same";
      const expected = {
        idle: { edit: "scheduled", flush: "same", discard },
        scheduled: { edit: "scheduled", flush: "idle", discard: "idle" },
      } as const;
      expect(
        checkTransitions<State, Event>({ transition: nextAutosave, states, events, expected }),
      ).toEqual([]);
    });
  }

  it("remembers a written copy until it is discarded", () => {
    let s: State = { kind: "idle", stored: false };
    for (const e of [events.edit, events.flush, events.edit] as const) s = nextAutosave(s, e);
    expect(s).toEqual({ kind: "scheduled", snapshot: "v2", stored: true });
    expect(nextAutosave(s, events.discard)).toEqual({ kind: "idle", stored: false });
  });
});
