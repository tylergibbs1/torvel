import type { XY } from "../../data/types.ts";

/**
 * Camera commands from the command list (toolbar, ⌘K, shortcuts, dock buttons) to whichever
 * canvas is mounted (Process, Layout or 3D), and navigation sync between the plan and the 3D scene in split view. Module-level
 * pub/sub: nothing here renders, and nothing here owns state beyond the last synced view.
 */
export type CameraCommand =
  | { readonly type: "top-view" }
  | { readonly type: "orbit"; readonly direction: 1 | -1 }
  | { readonly type: "fit-scene" }
  | { readonly type: "frame-selection"; readonly ids: readonly string[] }
  | { readonly type: "frame-ids"; readonly ids: readonly string[] }
  /** Zoom in (1) or out (-1) by one step about the centre of the view. */
  | { readonly type: "zoom"; readonly direction: 1 | -1 }
  /** Back to 100%. */
  | { readonly type: "zoom-reset" };

type Listener<T> = (value: T) => void;

function channel<T>() {
  const listeners = new Set<Listener<T>>();
  return {
    emit(value: T) {
      for (const l of listeners) l(value);
    },
    on(l: Listener<T>): () => void {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
    get size() {
      return listeners.size;
    },
  };
}

export const cameraCommands = channel<CameraCommand>();

/**
 * The view both spatial panes agree on in split view: the floor point at the centre, the floor
 * width shown there (metres), and the 3D camera's azimuth (the plan draws it as a view cone).
 */
export interface SyncedView {
  readonly from: "plan" | "scene";
  readonly target: XY;
  readonly viewWidth: number;
  readonly azimuth: number;
}

export const navSync = channel<SyncedView>();

let last: SyncedView | null = null;
navSync.on((v) => {
  last = v;
});

/** The last view either pane published, for a pane that mounts into an existing split. */
export const lastSyncedView = (): SyncedView | null => last;
