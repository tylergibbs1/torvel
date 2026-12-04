import type { Movement } from "@torvel/contracts";
import { create } from "zustand";
import type { MovementRun } from "../../data/server/protocol.ts";
import type { DrawTool } from "./tools.ts";

type Pt = [number, number];

/** A drawing gesture in progress on the plan (floor metres). */
export type Draft =
  | { readonly kind: "none" }
  | { readonly kind: "polyline"; readonly points: readonly Pt[]; readonly cursor: Pt | null }
  | { readonly kind: "drag"; readonly from: Pt; readonly to: Pt };

/** A movement run for playback, from asking to playing it back. */
export type Playback =
  | { readonly kind: "none" }
  | { readonly kind: "running"; readonly durationS: number }
  | { readonly kind: "failed"; readonly message: string }
  | {
      readonly kind: "ready";
      readonly result: MovementRun;
      /** What the run drew; the run is stale once the document's movement is another. */
      readonly drawn: Movement;
      readonly endMs: number;
      readonly tMs: number;
      readonly playing: boolean;
    };

/** Playback durations offered, seconds. */
export const RUN_DURATIONS = [300, 600, 1800, 3600] as const;
export type RunDuration = (typeof RUN_DURATIONS)[number];
/** Model seconds per real second while playing. */
export const PLAYBACK_SPEEDS = [1, 5, 20, 60] as const;
export type PlaybackSpeed = (typeof PLAYBACK_SPEEDS)[number];

interface MovementUi {
  readonly tool: DrawTool | null;
  readonly draft: Draft;
  readonly playback: Playback;
  readonly durationS: RunDuration;
  readonly speed: PlaybackSpeed;
  readonly density: boolean;
  setTool(tool: DrawTool | null): void;
  setDraft(draft: Draft): void;
  setDuration(durationS: RunDuration): void;
  setSpeed(speed: PlaybackSpeed): void;
  toggleDensity(): void;
  runStarted(durationS: number): void;
  runFailed(message: string): void;
  runReady(result: MovementRun, drawn: Movement): void;
  seek(tMs: number): void;
  setPlaying(playing: boolean): void;
  /** Advances a playing run by `realMs` of wall time; stops at the end. */
  tick(realMs: number): void;
  clearRun(): void;
}

const NO_DRAFT: Draft = { kind: "none" };

export const useMovement = create<MovementUi>()((set, get) => ({
  tool: null,
  draft: NO_DRAFT,
  playback: { kind: "none" },
  durationS: 600,
  speed: 20,
  density: false,
  setTool: (tool) => set({ tool, draft: NO_DRAFT }),
  setDraft: (draft) => set({ draft }),
  setDuration: (durationS) => set({ durationS }),
  setSpeed: (speed) => set({ speed }),
  toggleDensity: () => set({ density: !get().density }),
  runStarted: (durationS) => set({ playback: { kind: "running", durationS } }),
  runFailed: (message) => set({ playback: { kind: "failed", message } }),
  runReady: (result, drawn) => {
    set({
      playback: {
        kind: "ready",
        result,
        drawn,
        endMs: Math.max(result.pedestrians?.nowMs ?? 0, result.traffic?.nowMs ?? 0),
        tMs: 0,
        playing: true,
      },
    });
    startClock();
  },
  seek: (tMs) => {
    const p = get().playback;
    if (p.kind === "ready")
      set({ playback: { ...p, tMs: Math.min(p.endMs, Math.max(0, tMs)), playing: false } });
  },
  setPlaying: (playing) => {
    const p = get().playback;
    if (p.kind !== "ready") return;
    // Play from the start again once the end is reached.
    const tMs = playing && p.tMs >= p.endMs ? 0 : p.tMs;
    set({ playback: { ...p, playing, tMs } });
    if (playing) startClock();
  },
  tick: (realMs) => {
    const p = get().playback;
    if (p.kind !== "ready" || !p.playing) return;
    const tMs = Math.min(p.endMs, p.tMs + realMs * get().speed);
    set({ playback: { ...p, tMs, playing: tMs < p.endMs } });
  },
  clearRun: () => set({ playback: { kind: "none" } }),
}));

/** The run being played back, or null; for per-frame reads that must not re-render. */
export function readyRun(): Extract<Playback, { kind: "ready" }> | null {
  const p = useMovement.getState().playback;
  return p.kind === "ready" ? p : null;
}

/** The result being played back; stable while the playhead moves, so it re-renders only on a new run. */
export const useRunResult = () =>
  useMovement((s) => (s.playback.kind === "ready" ? s.playback.result : null));

/** A run is playing: the canvases draw every frame. */
export const usePlaying = () =>
  useMovement((s) => s.playback.kind === "ready" && s.playback.playing);

/**
 * One playback clock for every canvas showing the run (Layout and 3D side by side play the
 * same time): animation frames advance it while the run plays and stop when it pauses or ends.
 */
let frame = 0;
let last = 0;
function startClock() {
  if (frame !== 0 || typeof requestAnimationFrame === "undefined") return;
  last = 0;
  const step = (now: number) => {
    useMovement.getState().tick(last === 0 ? 0 : now - last);
    last = now;
    frame = readyRun()?.playing ? requestAnimationFrame(step) : 0;
  };
  frame = requestAnimationFrame(step);
}
