import { describe, expect, it } from "vitest";
import {
  CloseActions,
  type CloseEvent,
  type CloseGuard,
  nextCloseGuard,
} from "../src/close-guard.ts";

describe("close guard", () => {
  it("answers every state × event as its table says", () => {
    const states: { readonly [K in CloseGuard["kind"]]: CloseGuard } = {
      open: { kind: "open" },
      asking: { kind: "asking" },
      allowed: { kind: "allowed" },
      quitting: { kind: "quitting" },
    };
    const events = {
      ask: { type: "ask" },
      yes: { type: "answered", ok: true },
      no: { type: "answered", ok: false },
      quit: { type: "quit" },
    } as const satisfies Record<string, CloseEvent>;
    type Cell = CloseGuard["kind"] | "same";
    const expected: {
      readonly [K in CloseGuard["kind"]]: { readonly [E in keyof typeof events]: Cell };
    } = {
      open: { ask: "asking", yes: "same", no: "same", quit: "quitting" },
      asking: { ask: "same", yes: "allowed", no: "open", quit: "quitting" },
      allowed: { ask: "same", yes: "same", no: "same", quit: "quitting" },
      quitting: { ask: "same", yes: "same", no: "same", quit: "same" },
    };
    for (const [kind, state] of Object.entries(states) as [CloseGuard["kind"], CloseGuard][]) {
      for (const [name, event] of Object.entries(events) as [keyof typeof events, CloseEvent][]) {
        const next = nextCloseGuard(state, event);
        expect(next === state ? "same" : next.kind, `${kind} × ${name}`).toBe(expected[kind][name]);
      }
    }
  });
});

describe("close actions sent to the window", () => {
  it("resolve with the window's answer, once", async () => {
    const actions = new CloseActions();
    const sent: number[] = [];
    const answer = actions.request("save", (r) => sent.push(r.id));
    actions.done(sent[0] ?? -1, true);
    actions.done(sent[0] ?? -1, false);
    expect(await answer).toBe(true);
  });

  it("fail when the page reloads before answering, so closing cannot hang forever", async () => {
    // Regression: a renderer that reloaded after reporting unsaved work never answered the
    // save request, and every later close or quit waited on it until the app was killed.
    const actions = new CloseActions();
    const answer = actions.request("save", () => {});
    actions.abandon();
    expect(await answer).toBe(false);
  });
});
