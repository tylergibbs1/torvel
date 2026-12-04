import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";

/** What the pointer is over in the lanes: a track and an instant (and where to put the readout). */
export interface TimelineHover {
  readonly trackId: string;
  readonly ms: number;
  /** Column under the pointer, [fromMs, toMs): what one pixel of the lane summarises. */
  readonly spanMs: readonly [number, number];
  readonly x: number;
  readonly y: number;
}

/** Kept apart from the timeline store so a pointer move re-renders only the readout. */
export const hoverStore = createStore<{ hover: TimelineHover | null }>()(() => ({ hover: null }));

export const useTimelineHover = (): TimelineHover | null => useStore(hoverStore, (s) => s.hover);

export function setHover(hover: TimelineHover | null): void {
  hoverStore.setState({ hover });
}
