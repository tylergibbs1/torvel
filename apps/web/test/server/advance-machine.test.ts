import { type Cell, checkTransitions } from "@torvel/fixtures";
import { describe, expect, it } from "vitest";
import {
  type Advance,
  type AdvanceEvent,
  type Ask,
  nextAdvance,
  sent,
} from "../../src/data/server/advance-machine.ts";

const STEP: Ask = { kind: "step" };
const SEEK: Ask = { kind: "seek", toMs: 600_000 };
const ADVANCE: Ask = { kind: "advance", byMs: 16 };

const states = {
  waiting: { kind: "waiting", next: null },
  idle: { kind: "idle" },
  busy: { kind: "busy", current: ADVANCE, next: null },
  ended: { kind: "ended" },
} as const;

describe("playback advance machine", () => {
  it.each([STEP, SEEK, ADVANCE])("answers every state × event for a %o ask", (ask) => {
    const waits = ask.kind !== "advance";
    const answer: {
      readonly [K in Advance["kind"]]: (e: AdvanceEvent["type"]) => Cell<Advance["kind"]>;
    } = {
      // Asks wait (a frame's advance does not); the start sends the first request.
      waiting: (e) =>
        e === "ask"
          ? waits
            ? "waiting"
            : "same"
          : e === "started"
            ? "busy"
            : e === "end"
              ? "ended"
              : "same",
      idle: (e) => (e === "ask" ? "busy" : e === "end" ? "ended" : "same"),
      busy: (e) =>
        e === "ask"
          ? waits
            ? "busy"
            : "same"
          : e === "landed"
            ? "idle"
            : e === "end"
              ? "ended"
              : "same",
      ended: () => "same",
    };
    expect(
      checkTransitions<Advance, AdvanceEvent>({
        transition: nextAdvance,
        states,
        events: {
          ask: { type: "ask", ask },
          started: { type: "started", first: { kind: "seek", toMs: 0 } },
          landed: { type: "landed" },
          end: { type: "end" },
        },
        expected: (from, type) => answer[from](type),
      }),
    ).toEqual([]);
  });

  /** The requests sent, in order, after `events` from `start`. */
  const play = (start: Advance, events: readonly AdvanceEvent[]) => {
    const out: Ask[] = [];
    events.reduce((s, e) => {
      const next = nextAdvance(s, e);
      const ask = sent(s, next);
      if (ask !== null) out.push(ask);
      return next;
    }, start);
    return out;
  };
  const ask = (a: Ask): AdvanceEvent => ({ type: "ask", ask: a });
  const landed: AdvanceEvent = { type: "landed" };

  it("lets a seek replace a step that waits, so the playhead stops where it was put", () => {
    expect(play(states.busy, [ask(STEP), ask(SEEK), landed, landed])).toEqual([SEEK]);
  });

  it("runs a step asked for after a seek from where the seek lands", () => {
    expect(play(states.busy, [ask(SEEK), ask(STEP), landed, landed, landed])).toEqual([SEEK, STEP]);
  });

  it("sends what was asked while the job started right after its first request", () => {
    const first: Ask = { kind: "seek", toMs: 0 };
    expect(play(states.waiting, [ask(STEP), { type: "started", first }, landed, landed])).toEqual([
      first,
      STEP,
    ]);
  });

  it("sends nothing once the run ended", () => {
    expect(play(states.busy, [ask(STEP), { type: "end" }, landed, ask(SEEK)])).toEqual([]);
  });
});
