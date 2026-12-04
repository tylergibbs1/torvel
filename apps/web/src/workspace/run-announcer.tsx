import { useEffect, useRef, useState } from "react";
import type { RunStatus } from "../data/types.ts";
import { latestThrottle } from "../lib/throttle.ts";
import { t } from "../locales/t.ts";
import { useRunStatus } from "../state/run-store.ts";

/** How often the live region may speak; a burst of transitions ends on the last one. */
export const ANNOUNCE_MS = 1000;

/** What a screen reader hears when the run moves to `status`; null: say nothing. */
export function runAnnouncement(
  previous: RunStatus | null,
  status: RunStatus | null,
): string | null {
  if (previous === status) return null;
  if (status === null) return previous === null ? null : t("run.announce.stopped");
  return t(`run.announce.${status}`);
}

/**
 * A visually hidden polite live region for run state. It speaks on status transitions only, never
 * per frame, and at most once per ANNOUNCE_MS.
 */
export function RunAnnouncer() {
  const status = useRunStatus();
  const previous = useRef<RunStatus | null>(null);
  const [text, setText] = useState("");
  const throttle = useRef(latestThrottle<string>(ANNOUNCE_MS, setText));
  useEffect(() => () => throttle.current.cancel(), []);
  useEffect(() => {
    const said = runAnnouncement(previous.current, status);
    previous.current = status;
    if (said !== null) throttle.current.push(said);
  }, [status]);
  return (
    <div className="sr-only" aria-live="polite" aria-atomic="true" data-handle="run:announcer">
      {text}
    </div>
  );
}
