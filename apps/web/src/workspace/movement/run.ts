import type { WorkspaceSource } from "../../data/source.ts";
import type { ModelDocument } from "../../data/types.ts";
import { useMovement } from "./movement-store.ts";

/** Keyframe interval of playback runs, ms: smooth enough to walk and drive between. */
const PLAYBACK_SAMPLE_MS = 500;

/** The document draws something movement.run can run. */
export const hasDrawnMovement = (doc: ModelDocument) =>
  Boolean(doc.movement.pedestrians || doc.movement.traffic);

/** Runs what the document draws for the chosen duration and starts playing it back. */
export async function runMovement(source: WorkspaceSource, doc: ModelDocument): Promise<void> {
  const ui = useMovement.getState();
  const durationS = ui.durationS;
  ui.runStarted(durationS);
  try {
    const result = await source.runMovement(doc, {
      durationSeconds: durationS,
      seed: 1,
      sampleMs: PLAYBACK_SAMPLE_MS,
    });
    useMovement.getState().runReady(result, doc.movement);
  } catch (e) {
    useMovement.getState().runFailed(e instanceof Error ? e.message : String(e));
  }
}
