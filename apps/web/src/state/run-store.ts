import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";
import { source, type Unsubscribe, type WorkspaceSource } from "../data/source.ts";
import type { BlockLive, Kpis, LogEntry, RunFrame, RunSpeed, RunStatus } from "../data/types.ts";
import { latestThrottle } from "../lib/throttle.ts";
import { pushFrame } from "./frame-bus.ts";

/**
 * Run state for React. Frames reach the imperative layers through the frame bus at frame
 * rate; React only sees `slow`, the latest frame at most ~8×/s (always ending on the last
 * one), and the event log on the same cadence.
 */
interface RunState {
  /** The latest run frame, published at most every READOUT_MS for text readouts. */
  slow: RunFrame | null;
  log: readonly LogEntry[];
  speed: RunSpeed;
  setSpeed(speed: RunSpeed): void;
}

const READOUT_MS = 125;
export const LOG_CAP = 400;

const runStore = createStore<RunState>()((set) => ({
  slow: null,
  log: [],
  speed: 100,
  setSpeed: (speed) => {
    source.setRunSpeed(speed);
    set({ speed });
  },
}));

/**
 * What a component may select from the run store: a primitive (or an action). A selector that
 * returns an object from a frame would get a new one on every readout and re-render with it,
 * so it does not typecheck; read objects through the narrow hooks below instead.
 */
type Readout = string | number | boolean | null | undefined | ((...args: never[]) => unknown);

export function useRun<T extends Readout>(select: (s: RunState) => T): T {
  return useStore(runStore, select);
}
useRun.getState = runStore.getState;
useRun.subscribe = runStore.subscribe;

/** One primitive field of a block's live data; undefined while no run is live. */
export function useBlockLive<T extends Readout>(
  id: string,
  pick: (b: BlockLive) => T,
): T | undefined {
  return useRun((s) => {
    const b = s.slow?.blocks[id];
    return b === undefined ? undefined : pick(b);
  });
}

/** One KPI; undefined while no run is live. */
export function useKpi<K extends keyof Kpis>(key: K): Kpis[K] | undefined {
  return useRun((s) => s.slow?.kpis[key]);
}

/** The run's event log, newest last; a new array only when entries are added or reset. */
export const useRunLog = (): readonly LogEntry[] => useStore(runStore, (s) => s.log);

export const useRunStatus = (): RunStatus | null => useRun((s) => s.slow?.status ?? null);
export const useRunActive = (): boolean =>
  useRun((s) => s.slow?.status === "running" || s.slow?.status === "paused");

/** Adds what is new in `incoming` (by seq) to `prev`, keeping the newest LOG_CAP; [] resets. */
export function appendLog(
  prev: readonly LogEntry[],
  incoming: readonly LogEntry[],
): readonly LogEntry[] {
  if (incoming.length === 0) return prev.length === 0 ? prev : [];
  const lastSeq = prev[prev.length - 1]?.seq ?? -1;
  const fresh = incoming.filter((e) => e.seq > lastSeq);
  if (fresh.length === 0) return prev;
  const next = prev.concat(fresh);
  return next.length > LOG_CAP ? next.slice(next.length - LOG_CAP) : next;
}

type RunStream = Pick<WorkspaceSource, "subscribeRun" | "subscribeLog">;

/** Connects a source's run and log streams to the frame bus and the store. Call once. */
export function connectRunStream(stream: RunStream): Unsubscribe {
  const readouts = latestThrottle<RunFrame | null>(READOUT_MS, (slow) => {
    runStore.setState({ slow });
  });
  const logs = latestThrottle<readonly LogEntry[]>(READOUT_MS, (incoming) => {
    const log = appendLog(runStore.getState().log, incoming);
    if (log !== runStore.getState().log) runStore.setState({ log });
  });

  const offRun = stream.subscribeRun((frame) => {
    pushFrame(frame);
    const shown = runStore.getState().slow;
    const urgent = frame === null || frame.status !== "running" || frame.status !== shown?.status;
    readouts.push(frame, { urgent });
  });
  const offLog = stream.subscribeLog((entries) => {
    logs.push(entries, { urgent: entries.length === 0 });
  });
  return () => {
    offRun();
    offLog();
    readouts.cancel();
    logs.cancel();
  };
}
