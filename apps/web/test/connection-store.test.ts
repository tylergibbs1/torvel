import { type Cell, checkTransitions } from "@torvel/fixtures";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ServerConnection } from "../src/data/source.ts";
import {
  followConnection,
  type Link,
  type LinkEvent,
  linkReducer,
  OFFLINE_AFTER_MS,
  RECONNECT_GRACE_MS,
  shownConnection,
} from "../src/state/connection-store.ts";

afterEach(() => {
  vi.useRealTimers();
});

/** A source whose socket state the test sets, counting reconnect requests. */
function fakeLink() {
  let listener: ((s: ServerConnection) => void) | null = null;
  let retries = 0;
  return {
    link: {
      subscribeConnection(l: (s: ServerConnection) => void) {
        listener = l;
        return () => {
          listener = null;
        };
      },
      reconnect() {
        retries++;
      },
    },
    set: (s: ServerConnection) => listener?.(s),
    retries: () => retries,
  };
}

function follow() {
  vi.useFakeTimers();
  const fake = fakeLink();
  const seen: ServerConnection[] = [];
  const handle = followConnection(fake.link, (s) => seen.push(s));
  return { ...fake, seen, handle };
}

describe("connection state machine", () => {
  const run = (events: readonly LinkEvent[]): Link =>
    events.reduce(linkReducer, { kind: "connecting" } as Link);

  it("answers every link state × event as its table says", () => {
    const states = {
      local: { kind: "local" },
      connecting: { kind: "connecting" },
      connected: { kind: "connected" },
      dropped: { kind: "dropped" },
      reconnecting: { kind: "reconnecting" },
      offline: { kind: "offline" },
    } as const;
    // The timers and Retry only act in their own waiting state; elsewhere they are stale.
    const timers = {
      grace: { type: "grace" },
      giveUp: { type: "giveUp" },
      retry: { type: "retry" },
    } as const;
    const quiet = { grace: "same", giveUp: "same", retry: "same" } as const;
    const waits = {
      local: quiet,
      connecting: quiet,
      connected: quiet,
      dropped: { grace: "reconnecting", giveUp: "offline", retry: "same" },
      reconnecting: { grace: "same", giveUp: "offline", retry: "same" },
      offline: { grace: "same", giveUp: "same", retry: "reconnecting" },
    } as const;
    // The socket's own word is final for local, connected and offline; a reconnecting socket
    // drops a live link quietly first and leaves a link already showing a problem alone.
    const socket: { readonly [S in ServerConnection]: (from: Link["kind"]) => Cell<Link["kind"]> } =
      {
        local: () => "local",
        connected: () => "connected",
        offline: () => "offline",
        reconnecting: (from) =>
          from === "connected" ? "dropped" : from === "connecting" ? "reconnecting" : "same",
      };
    for (const state of Object.keys(socket) as ServerConnection[]) {
      const mismatches = checkTransitions<Link, LinkEvent>({
        transition: linkReducer,
        states,
        events: { ...timers, socket: { type: "socket", state } },
        expected: (from, type) => (type === "socket" ? socket[state](from) : waits[from][type]),
      });
      expect(mismatches, `socket ${state}`).toEqual([]);
    }
  });

  it("treats a timer that fires late as stale", () => {
    // The grace timer of an earlier drop must not show "Reconnecting" after the link came back.
    const back = run([{ type: "socket", state: "connected" }, { type: "grace" }]);
    expect(back).toEqual({ kind: "connected" });
    const off = run([{ type: "socket", state: "reconnecting" }, { type: "giveUp" }]);
    expect(shownConnection(off)).toBe("offline");
  });

  it("hides a drop that recovers within the grace period", () => {
    const { set, seen } = follow();
    set("connected");
    set("reconnecting");
    vi.advanceTimersByTime(RECONNECT_GRACE_MS / 2);
    set("connected");
    vi.advanceTimersByTime(OFFLINE_AFTER_MS * 2);
    expect(seen).toEqual(["connected"]);
  });

  it("shows Reconnecting after the grace period, then Offline when it never comes back", () => {
    const { set, seen } = follow();
    set("connected");
    set("reconnecting");
    vi.advanceTimersByTime(RECONNECT_GRACE_MS);
    expect(seen).toEqual(["connected", "reconnecting"]);
    vi.advanceTimersByTime(OFFLINE_AFTER_MS);
    expect(seen).toEqual(["connected", "reconnecting", "offline"]);
  });

  it("goes offline at once when the client gives up", () => {
    const { set, seen } = follow();
    set("connected");
    set("offline");
    expect(seen).toEqual(["connected", "offline"]);
  });

  it("Retry asks the source to reconnect and shows Reconnecting again until it gives up", () => {
    const { set, seen, handle, retries } = follow();
    set("connected");
    set("reconnecting");
    vi.advanceTimersByTime(RECONNECT_GRACE_MS + OFFLINE_AFTER_MS);
    expect(seen.at(-1)).toBe("offline");
    handle.retry();
    expect(retries()).toBe(1);
    expect(seen.at(-1)).toBe("reconnecting");
    vi.advanceTimersByTime(OFFLINE_AFTER_MS);
    expect(seen.at(-1)).toBe("offline");
    handle.retry();
    set("connected");
    expect(seen.at(-1)).toBe("connected");
    // A recovered link stays connected: no timer from the retry fires later.
    vi.advanceTimersByTime(OFFLINE_AFTER_MS * 2);
    expect(seen.at(-1)).toBe("connected");
  });

  it("Retry does nothing while connected", () => {
    const { set, handle, retries, seen } = follow();
    set("connected");
    handle.retry();
    expect(retries()).toBe(0);
    expect(seen).toEqual(["connected"]);
  });

  it("the sample has no link to lose", () => {
    const { set, seen } = follow();
    set("local");
    expect(seen).toEqual(["local"]);
  });
});
