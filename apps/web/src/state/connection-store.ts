import { useSyncExternalStore } from "react";
import { type ServerConnection, source, type Unsubscribe } from "../data/source.ts";

/** A dropped socket usually comes back at once; only a longer outage is worth showing. */
export const RECONNECT_GRACE_MS = 1000;
/**
 * The client retries forever, so its socket never reports "offline" on its own. A reconnect that
 * has not succeeded this long after it was shown is offline: the user should stop waiting and
 * gets a Retry.
 */
export const OFFLINE_AFTER_MS = 10_000;

/**
 * The link to the local server as the UI tracks it. `dropped` is a socket that just closed and is
 * still inside the grace period, so it is shown as connected.
 */
export type Link =
  | { readonly kind: "local" }
  | { readonly kind: "connecting" }
  | { readonly kind: "connected" }
  | { readonly kind: "dropped" }
  | { readonly kind: "reconnecting" }
  | { readonly kind: "offline" };

/** What moves the link: the socket, the two timers, and the user's Retry. */
export type LinkEvent =
  | { readonly type: "socket"; readonly state: ServerConnection }
  | { readonly type: "grace" }
  | { readonly type: "giveUp" }
  | { readonly type: "retry" };

/** The link after `event`. Timers that fire after the link moved on change nothing. */
export function linkReducer(link: Link, event: LinkEvent): Link {
  switch (event.type) {
    case "socket":
      switch (event.state) {
        case "local":
          return { kind: "local" };
        case "connected":
          return { kind: "connected" };
        case "offline":
          return { kind: "offline" };
        case "reconnecting":
          // A link that was up drops quietly first; one already showing a problem keeps it.
          return link.kind === "connected"
            ? { kind: "dropped" }
            : link.kind === "connecting"
              ? { kind: "reconnecting" }
              : link;
      }
      return link;
    case "grace":
      return link.kind === "dropped" ? { kind: "reconnecting" } : link;
    case "giveUp":
      return link.kind === "dropped" || link.kind === "reconnecting" ? { kind: "offline" } : link;
    case "retry":
      return link.kind === "offline" ? { kind: "reconnecting" } : link;
  }
}

/** What the status strip shows for a link. */
export function shownConnection(link: Link): ServerConnection {
  switch (link.kind) {
    case "local":
      return "local";
    case "connected":
    case "dropped":
      return "connected";
    case "connecting":
    case "reconnecting":
      return "reconnecting";
    case "offline":
      return "offline";
  }
}

/** The part of a source the link follows. */
export interface LinkSource {
  subscribeConnection(listener: (state: ServerConnection) => void): Unsubscribe;
  /** Tries to reconnect now instead of at the next backoff step. */
  reconnect(): void;
}

/**
 * Runs the link state machine on `link`'s socket states, with the grace and give-up timers, and
 * calls `publish` whenever what the strip shows changes.
 */
export function followConnection(
  link: LinkSource,
  publish: (state: ServerConnection) => void,
  { graceMs = RECONNECT_GRACE_MS, offlineMs = OFFLINE_AFTER_MS } = {},
): { readonly retry: () => void; readonly stop: Unsubscribe } {
  let state: Link = { kind: "connecting" };
  let shown: ServerConnection | null = null;
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const after = (ms: number, event: LinkEvent) => {
    const id = setTimeout(() => {
      timers.delete(id);
      dispatch(event);
    }, ms);
    timers.add(id);
  };
  const dispatch = (event: LinkEvent) => {
    const prev = state;
    state = linkReducer(state, event);
    if (state.kind !== prev.kind) {
      for (const id of timers) clearTimeout(id);
      timers.clear();
      // Entering a waiting state starts its clock; every other state needs none.
      if (state.kind === "dropped") after(graceMs, { type: "grace" });
      if (state.kind === "reconnecting") after(offlineMs, { type: "giveUp" });
    }
    const next = shownConnection(state);
    if (next !== shown) {
      shown = next;
      publish(next);
    }
  };
  const off = link.subscribeConnection((s) => dispatch({ type: "socket", state: s }));
  return {
    retry: () => {
      if (state.kind !== "offline") return;
      dispatch({ type: "retry" });
      link.reconnect();
    },
    stop: () => {
      off();
      for (const id of timers) clearTimeout(id);
      timers.clear();
    },
  };
}

let current: ServerConnection = "local";
const listeners = new Set<() => void>();
let followed: ReturnType<typeof followConnection> | null = null;

function start() {
  followed ??= followConnection(source, (s) => {
    current = s;
    for (const l of listeners) l();
  });
}

/** The local server link as the status strip shows it. */
export function useServerConnection(): ServerConnection {
  return useSyncExternalStore(
    (l) => {
      start();
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
}

/** The Retry on "Offline": reconnects now and shows Reconnecting until it works or gives up. */
export function retryConnection(): void {
  start();
  followed?.retry();
}
