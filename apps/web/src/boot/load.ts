import type { ReactNode } from "react";
import { source } from "../data/source.ts";
import { timings } from "../lib/timings.ts";
import type { LoadStage } from "./boot-phase.ts";

/** A failed load, with the step that failed, so the boot screen blames the right thing. */
export class LoadError extends Error {
  readonly stage: LoadStage;
  readonly error: unknown;
  constructor(stage: LoadStage, error: unknown) {
    super(error instanceof Error ? error.message : String(error));
    this.name = "LoadError";
    this.stage = stage;
    this.error = error;
  }
}

const step = <T>(stage: LoadStage, run: () => Promise<T>): Promise<T> =>
  run().catch((error: unknown) => {
    throw new LoadError(stage, error);
  });

let loading: Promise<ReactNode> | null = null;

/** Loads the project, then the workspace code; once per page, however often React mounts Boot. */
export function loadWorkspace(): Promise<ReactNode> {
  loading ??= (async () => {
    timings.start("projectOpen");
    const initial = await step("project", () => source.loadProject());
    const { workspaceRoot } = await step("app", () => import("./workspace-root.tsx"));
    return workspaceRoot(initial);
  })();
  return loading;
}
