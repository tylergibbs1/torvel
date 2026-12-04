import { type ReactNode, useEffect, useReducer, useState } from "react";
import { probeServer } from "../data/server/probe.ts";
import { sourceChoice } from "../data/source.ts";
import { timings } from "../lib/timings.ts";
import { type BootActions, BootScreen } from "./BootScreen.tsx";
import {
  type BootPhase,
  bootReducer,
  displayAddress,
  initialBootPhase,
  SLOW_AFTER_MS,
  STATUS_AFTER_MS,
} from "./boot-phase.ts";
import { LoadError, loadWorkspace } from "./load.ts";
import { WorkspaceBoundary } from "./WorkspaceBoundary.tsx";

const address =
  sourceChoice.kind === "server"
    ? displayAddress(sourceChoice.endpoint.url)
    : sourceChoice.kind === "misconfigured"
      ? displayAddress(sourceChoice.server)
      : "";

const actions: BootActions = {
  retry: () => window.location.reload(),
  openSample: () => {
    window.location.search = "?sample";
  },
};

/**
 * The window's first and only root. It draws the workspace's shape at once, opens the source the
 * window was given and, once the project is in, hands over to the workspace.
 */
export function Boot() {
  const [phase, dispatch] = useReducer(
    (p: BootPhase, e: Parameters<typeof bootReducer>[1]) => bootReducer(p, e, address),
    sourceChoice,
    initialBootPhase,
  );
  const [workspace, setWorkspace] = useState<ReactNode>(null);
  const blocked = phase.kind === "failed" && phase.failure.kind === "misconfigured";
  const connecting = phase.kind === "connecting";

  useEffect(() => timings.endAfterPaint("boot"), []);

  // The waiting clock belongs to the connecting phase: leaving it (ready or failed) stops it.
  useEffect(() => {
    if (!connecting) return;
    let alive = true;
    const timers = [
      window.setTimeout(() => dispatch({ type: "waited", wait: "status" }), STATUS_AFTER_MS),
      window.setTimeout(() => dispatch({ type: "waited", wait: "slow" }), SLOW_AFTER_MS),
    ];
    // Most boots connect well inside a second; only a slow one is worth asking the server why.
    if (sourceChoice.kind === "server") {
      const { endpoint } = sourceChoice;
      timers.push(
        window.setTimeout(() => {
          void probeServer(endpoint).then((result) => {
            if (alive) dispatch({ type: "probed", result });
          });
        }, STATUS_AFTER_MS),
      );
    }
    return () => {
      alive = false;
      for (const id of timers) window.clearTimeout(id);
    };
  }, [connecting]);

  useEffect(() => {
    if (blocked) return;
    let alive = true;
    loadWorkspace().then(
      (node) => {
        if (!alive) return;
        setWorkspace(node);
        dispatch({ type: "loaded" });
      },
      (error: unknown) => {
        if (!alive) return;
        const stage = error instanceof LoadError ? error.stage : "project";
        dispatch({
          type: "load-failed",
          stage,
          error: error instanceof LoadError ? error.error : error,
        });
      },
    );
    return () => {
      alive = false;
    };
  }, [blocked]);

  if (phase.kind === "ready")
    return <WorkspaceBoundary actions={actions}>{workspace}</WorkspaceBoundary>;
  return <BootScreen phase={phase} address={address} actions={actions} />;
}
