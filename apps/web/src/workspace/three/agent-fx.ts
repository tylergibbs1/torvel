import { create } from "zustand";
import type { ModelDocument } from "../../data/types.ts";
import { type FloorChange, floorChanges, GLOW_MS } from "./agent-edits.ts";

/**
 * Agent edits in flight: which objects are animating into place and since when. The scene
 * reads `editAnimation` every frame; React only sees the set of ids (to release those machines
 * from instancing) when an edit starts and when it ends.
 */
interface Running {
  readonly change: FloorChange;
  readonly start: number;
}

const running = new Map<string, Running>();

export const useAgentFx = create<{ ids: readonly string[] }>(() => ({ ids: [] }));

export const editAnimation = (id: string): Running | undefined => running.get(id);

let timer: ReturnType<typeof setTimeout> | null = null;

function publish() {
  useAgentFx.setState({ ids: [...running.keys()] });
}

/**
 * Starts animations for what changed between two revisions; returns the changed ids (for the
 * follow camera). Ends them after the glow fades.
 */
export function animateRevision(before: ModelDocument, after: ModelDocument): string[] {
  const changes = floorChanges(before, after);
  if (changes.length === 0) return [];
  const now = performance.now();
  for (const change of changes) running.set(change.id, { change, start: now });
  publish();
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    const t = performance.now();
    for (const [id, r] of running) if (t - r.start >= GLOW_MS) running.delete(id);
    publish();
  }, GLOW_MS + 50);
  return changes.map((c) => c.id);
}
