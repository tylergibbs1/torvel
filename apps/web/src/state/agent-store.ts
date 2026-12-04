import { useSyncExternalStore } from "react";
import { type AgentToken, source } from "../data/source.ts";
import type { AgentActivity } from "../data/types.ts";

/**
 * The feed as the UI may show it: still loading (a skeleton, never "no activity"), loaded, or
 * failed to load (with a way to try again).
 */
export type AgentFeedState =
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly activity: readonly AgentActivity[] }
  | { readonly kind: "failed" };

const NONE: readonly AgentActivity[] = [];
let feed: AgentFeedState = { kind: "loading" };
const listeners = new Set<() => void>();
let started = false;

function publish(next: AgentFeedState) {
  feed = next;
  for (const l of listeners) l();
}

/** True once the first full load answered: pushes before it are partial (an empty start). */
let loaded = false;

function load() {
  void source.getAgentActivity().then(
    (activity) => {
      loaded = true;
      publish({ kind: "ready", activity });
    },
    (err: unknown) => {
      console.error("Could not load agent activity:", err);
      if (!loaded) publish({ kind: "failed" });
    },
  );
}

/** Loads the feed once and, when agents are live, follows it once loaded. */
function start() {
  if (started) return;
  started = true;
  const agents = source.agents;
  if (agents !== null)
    agents.subscribeActivity((activity) => {
      if (loaded) publish({ kind: "ready", activity });
    });
  load();
}

/** Asks for the feed again after it failed to load. */
export function reloadAgentActivity(): void {
  loaded = false;
  publish({ kind: "loading" });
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
