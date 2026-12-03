import { useSyncExternalStore } from "react";
import { type AgentToken, source } from "../data/source.ts";
import type { AgentActivity } from "../data/types.ts";

let activity: readonly AgentActivity[] = [];
const listeners = new Set<() => void>();
let started = false;

function publish(next: readonly AgentActivity[]) {
  activity = next;
  for (const l of listeners) l();
}

/** Loads the feed once and, when agents are live, follows it. */
function start() {
  if (started) return;
  started = true;
  const agents = source.agents;
  if (agents !== null) agents.subscribeActivity(publish);
  void source.getAgentActivity().then(publish, (err: unknown) => {
    console.error("Could not load agent activity:", err);
  });
}

/** Agent activity, newest first, including approvals waiting for the user. */
export function useAgentActivity(): readonly AgentActivity[] {
  return useSyncExternalStore(
    (l) => {
      start();
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => activity,
  );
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
