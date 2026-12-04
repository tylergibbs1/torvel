import { create } from "zustand";
import type { HybridRunView } from "../../data/dynamics.ts";

/** Where every agent was at each sample of the last Dynamics run, with its legend. */
export type AgentTrack = NonNullable<NonNullable<HybridRunView["first"]["abm"]>["track"]>;

/** Wall time a whole run takes to play, whatever its length in model time. */
const PLAY_MS = 20_000;

type Playback =
  | { readonly kind: "none" }
  | {
      readonly kind: "ready";
      readonly track: AgentTrack;
      /** Model time of the last sample, in the agent model's units, and those units. */
      readonly stop: number;
      readonly units: string;
      readonly endMs: number;
      readonly tMs: number;
      readonly playing: boolean;
    };

interface AgentPlayback {
  readonly playback: Playback;
  load(track: AgentTrack, stop: number, units: string): void;
  seek(tMs: number): void;
  setPlaying(playing: boolean): void;
  /** Advances a playing run by `realMs` of wall time; stops at the end. */
  tick(realMs: number): void;
  clear(): void;
}

/**
 * The agents of the last Dynamics run, played back on Layout and in 3D from one clock, the way
 * a movement run plays (movement-store.ts).
 */
export const useAgentPlayback = create<AgentPlayback>()((set, get) => ({
  playback: { kind: "none" },
  load: (track, stop, units) => {
    set({
      playback: {
        kind: "ready",
        track,
        stop,
        units,
        endMs: track.log.frameMs.at(-1) ?? 0,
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
    const tMs = playing && p.tMs >= p.endMs ? 0 : p.tMs;
    set({ playback: { ...p, playing, tMs } });
    if (playing) startClock();
  },
  tick: (realMs) => {
    const p = get().playback;
    if (p.kind !== "ready" || !p.playing) return;
    const tMs = Math.min(p.endMs, p.tMs + (realMs * p.endMs) / PLAY_MS);
    set({ playback: { ...p, tMs, playing: tMs < p.endMs } });
  },
  clear: () => set({ playback: { kind: "none" } }),
}));

/** The run being played, for per-frame reads that must not re-render. */
export function readyAgents(): Extract<Playback, { kind: "ready" }> | null {
  const p = useAgentPlayback.getState().playback;
  return p.kind === "ready" ? p : null;
}

let frame = 0;
let last = 0;
function startClock() {
  if (frame !== 0 || typeof requestAnimationFrame === "undefined") return;
  const step = (now: number) => {
    useAgentPlayback.getState().tick(last === 0 ? 0 : now - last);
    last = now;
    const p = useAgentPlayback.getState().playback;
    if (p.kind === "ready" && p.playing) frame = requestAnimationFrame(step);
    else {
      frame = 0;
      last = 0;
    }
  };
  frame = requestAnimationFrame(step);
}
