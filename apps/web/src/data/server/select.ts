import type { WorkspaceSource } from "../source.ts";
import { ServerClient } from "./client.ts";
import { resolveEndpoint } from "./connection.ts";
import type { Unsubscribe } from "./emitter.ts";
import { ServerWorkspaceSource } from "./server-source.ts";

/**
 * Uses the server when one is configured (desktop bridge or `?server=`), else
 * `fallback()`. If the server cannot be reached when the project loads, the
 * workspace switches to the fallback, moving any live subscriptions with it.
 */
export function preferServer(fallback: () => WorkspaceSource): WorkspaceSource {
  const endpoint = typeof window === "undefined" ? null : resolveEndpoint(window);
  if (endpoint === null) return fallback();
  return withFallback(new ServerWorkspaceSource(new ServerClient(endpoint)), fallback);
}

export function withFallback(
  primary: WorkspaceSource,
  fallback: () => WorkspaceSource,
): WorkspaceSource {
  let active = primary;
  /** Live subscriptions, re-attached to the fallback if the workspace switches. */
  const live = new Set<{ attach: (s: WorkspaceSource) => Unsubscribe; off: Unsubscribe }>();
  const subscribe = (attach: (s: WorkspaceSource) => Unsubscribe): Unsubscribe => {
    const entry = { attach, off: attach(active) };
    live.add(entry);
    return () => {
      entry.off();
      live.delete(entry);
    };
  };
  const switchTo = (next: WorkspaceSource) => {
    active = next;
    for (const entry of live) {
      entry.off();
      entry.off = entry.attach(next);
    }
  };
  return {
    async loadProject() {
      try {
        return await primary.loadProject();
      } catch (err) {
        console.warn("Unbuilt server unavailable, using the built-in sample instead:", err);
        switchTo(fallback());
        return active.loadProject();
      }
    },
    save: (d, r, o) => active.save(d, r, o),
    location: () => active.location(),
    validate: (d) => active.validate(d),
    subscribeRevision: (l) => subscribe((s) => s.subscribeRevision(l)),
    startRun: (s, o) => active.startRun(s, o),
    pauseRun: () => active.pauseRun(),
    resumeRun: () => active.resumeRun(),
    stepRun: () => active.stepRun(),
    stopRun: () => active.stopRun(),
    setRunSpeed: (s) => active.setRunSpeed(s),
    subscribeRun: (l) => subscribe((s) => s.subscribeRun(l)),
    subscribeLog: (l) => subscribe((s) => s.subscribeLog(l)),
    getExperiment: () => active.getExperiment(),
    runExperiment: (d, s) => active.runExperiment(d, s),
    cancelExperiment: () => active.cancelExperiment(),
    subscribeExperiment: (l) => subscribe((s) => s.subscribeExperiment(l)),
    subscribeResults: (l) => subscribe((s) => s.subscribeResults(l)),
    modelHash: (d) => active.modelHash(d),
    parameterValue: (d, o, p) => active.parameterValue(d, o, p),
    getAgentActivity: () => active.getAgentActivity(),
    get collaboration() {
      return active.collaboration;
    },
    get agents() {
      return active.agents;
    },
  };
}
