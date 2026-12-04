import { useSyncExternalStore } from "react";
import { type AgentToken, source } from "../data/source.ts";
import type { AgentActivity } from "../data/types.ts";

/**
 * The feed as the UI may show it: still loading (a skeleton, never "no activity"), loaded, or
 * failed to load (with a way to try again). `load` counts requests, so only the newest one's
 * answer lands: a slow first load that fails cannot overwrite a reload that is under way.
 */
export type AgentFeedState =
  | { readonly kind: "loading"; readonly load: number }
  | { readonly kind: "ready"; readonly activity: readonly AgentActivity[] }
  | { readonly kind: "failed" };

export type AgentFeedEvent =
  | { readonly type: "load"; readonly load: number }
  | { readonly type: "loaded"; readonly load: number; readonly activity: readonly AgentActivity[] }
  | { readonly type: "load-failed"; readonly load: number }
  /** The server pushed the feed as it is now. A partial start before the first load is ignored. */
  | { readonly type: "pushed"; readonly activity: readonly AgentActivity[] };

export function nextFeed(feed: AgentFeedState, event: AgentFeedEvent): AgentFeedState {
  switch (event.type) {
    case "load":
      return { kind: "loading", load: event.load };
    case "loaded":
      return feed.kind === "loading" && feed.load === event.load
        ? { kind: "ready", activity: event.activity }
        : feed;
    case "load-failed":
      return feed.kind === "loading" && feed.load === event.load ? { kind: "failed" } : feed;
    case "pushed":
      return feed.kind === "ready" ? { kind: "ready", activity: event.activity } : feed;
  }
}

const NONE: readonly AgentActivity[] = [];
let feed: AgentFeedState = { kind: "loading", load: 0 };
const listeners = new Set<() => void>();
let loads = 0;
let following: "not-yet" | "following" = "not-yet";

function dispatch(event: AgentFeedEvent) {
  const next = nextFeed(feed, event);
  if (next === feed) return;
  feed = next;
  for (const l of listeners) l();
}

function load() {
  const n = ++loads;
  dispatch({ type: "load", load: n });
  void source.getAgentActivity().then(
    (activity) => dispatch({ type: "loaded", load: n, activity }),
    (err: unknown) => {
      console.error("Could not load agent activity:", err);
      dispatch({ type: "load-failed", load: n });
    },
  );
}

/** Loads the feed once and, when agents are live, follows it. */
function start() {
  if (following === "following") return;
  following = "following";
  source.agents?.subscribeActivity((activity) => dispatch({ type: "pushed", activity }));
  load();
}

/** Asks for the feed again (after it failed to load). */
export function reloadAgentActivity(): void {
  load();
}

const subscribe = (l: () => void) => {
  start();
  listeners.add(l);
  return () => listeners.delete(l);
};

/** The feed with its loading state, for the surface that lists it. */
export function useAgentFeed(): AgentFeedState {
  return useSyncExternalStore(subscribe, () => feed);
}

/** Agent activity, newest first, including approvals waiting for the user; none while loading. */
export function useAgentActivity(): readonly AgentActivity[] {
  return useSyncExternalStore(subscribe, () => (feed.kind === "ready" ? feed.activity : NONE));
}

let tokens: readonly AgentToken[] = [];
const tokenListeners = new Set<() => void>();
let tokensStarted = false;

/** Agent tokens issued on the server; empty when working offline. */
export function useAgentTokens(): readonly AgentToken[] {
  return useSyncExternalStore(
    (l) => {
      if (!tokensStarted && source.agents !== null) {
        tokensStarted = true;
        source.agents.subscribeTokens((next) => {
          tokens = next;
          for (const x of tokenListeners) x();
        });
      }
      tokenListeners.add(l);
      return () => tokenListeners.delete(l);
    },
    () => tokens,
  );
}
