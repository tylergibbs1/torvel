import type { RunHistory } from "@torvel/contracts";

/**
 * The run timeline's tracks (Perfetto's track model): run-wide KPI tracks and shift/downtime
 * bands on top, then one state lane per block in model order. Heights are fixed per kind, so a
 * track's place follows from the list alone.
 */

export const KPI_TRACKS = ["wip", "throughputPerHour", "utilization"] as const;
export type KpiTrack = (typeof KPI_TRACKS)[number];

/** Bands mark when any machine is off shift or down, shaded by the share of machines. */
export const BAND_TRACKS = ["offShift", "down"] as const;
export type BandTrack = (typeof BAND_TRACKS)[number];

export type Track =
  | { readonly kind: "kpi"; readonly id: `kpi:${KpiTrack}`; readonly kpi: KpiTrack }
  | { readonly kind: "band"; readonly id: `band:${BandTrack}`; readonly band: BandTrack }
  | {
      readonly kind: "state";
      readonly id: `block:${string}`;
      readonly block: string;
      readonly name: string;
    };

/** Track heights in px: a KPI area needs room for a shape, a state lane for its glyph. */
export const TRACK_HEIGHT: Readonly<Record<Track["kind"], number>> = {
  kpi: 32,
  band: 16,
  state: 20,
};

export interface PlacedTrack {
  readonly track: Track;
  readonly top: number;
  readonly height: number;
}

export interface TrackLayout {
  readonly tracks: readonly PlacedTrack[];
  readonly height: number;
}

export interface BlockName {
  readonly id: string;
  readonly name: string;
}

/**
 * Tracks for a run: the KPI tracks and bands always (an empty band says "none in this run"),
 * then a state lane for each block, in `blocks` order, that the history records.
 */
export function tracksFor(
  blocks: readonly BlockName[],
  history: Readonly<RunHistory> | null,
): readonly Track[] {
  const lanes = history?.objects ?? {};
  return [
    ...KPI_TRACKS.map((kpi) => ({ kind: "kpi" as const, id: `kpi:${kpi}` as const, kpi })),
    ...BAND_TRACKS.map((band) => ({ kind: "band" as const, id: `band:${band}` as const, band })),
    ...blocks.flatMap((b) =>
      b.id in lanes
        ? [{ kind: "state" as const, id: `block:${b.id}` as const, block: b.id, name: b.name }]
        : [],
    ),
  ];
}

export function layoutTracks(tracks: readonly Track[]): TrackLayout {
  let top = 0;
  const placed = tracks.map((track) => {
    const height = TRACK_HEIGHT[track.kind];
    const p = { track, top, height };
    top += height;
    return p;
  });
  return { tracks: placed, height: top };
}

/** The track under `y` (px from the first track's top), or null past the last. */
export function trackAt(layout: TrackLayout, y: number): PlacedTrack | null {
  if (y < 0) return null;
  for (const p of layout.tracks) if (y < p.top + p.height) return p;
  return null;
}
