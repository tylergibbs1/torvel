import { cx, Pressable, StatusDot } from "@torvel/ui";
import { memo } from "react";
import { fmt, pct } from "../../lib/format.ts";
import { t } from "../../locales/t.ts";
import { useBlockLive, useKpi } from "../../state/run-store.ts";
import { useUi } from "../../state/ui-store.ts";
import type { KpiTrack, PlacedTrack, Track } from "./tracks.ts";

/**
 * The DOM column beside the lanes: one label per track, the same height as its lane, so labels
 * stay crisp text, wrap nothing and scroll with the lanes. A block's label is a button that
 * selects the block (as a click on its lane does), with its state at the playhead.
 */
export const TrackLabels = memo(function TrackLabels({
  tracks,
  bandsEmpty,
}: {
  tracks: readonly PlacedTrack[];
  /** Bands with nothing in this run say so instead of showing an empty strip. */
  bandsEmpty: ReadonlySet<string>;
}) {
  return (
    <ul className="w-40 shrink-0 hairline-r" aria-label={t("timeline.lanes")}>
      {tracks.map((p) => (
        <li key={p.track.id} style={{ height: p.height }} className="hairline-b">
          <Label track={p.track} empty={bandsEmpty.has(p.track.id)} />
        </li>
      ))}
    </ul>
  );
});

function Label({ track, empty }: { track: Track; empty: boolean }) {
  switch (track.kind) {
    case "kpi":
      return <KpiLabel kpi={track.kpi} />;
    case "band":
      return (
        <span
          className="flex h-full items-center gap-1.5 px-2 text-11 text-muted-foreground"
          {...(empty ? { title: t("timeline.band.noneHint") } : {})}
        >
          <StatusDot state={track.band} label={t(`state.${track.band}`)} />
          <span className="truncate">{t(`timeline.track.${track.band}`)}</span>
          {empty && (
            <span className="ml-auto shrink-0 text-faint" data-handle={`timeline:${track.id}:none`}>
              {t("timeline.band.none")}
            </span>
          )}
        </span>
      );
    case "state":
      return <BlockLabel id={track.block} name={track.name} />;
  }
}

function KpiLabel({ kpi }: { kpi: KpiTrack }) {
  const value = useKpi(kpi);
  const shown =
    value === undefined
      ? t("kpi.empty")
      : kpi === "utilization"
        ? pct(value)
        : kpi === "throughputPerHour"
          ? `${fmt(value, 1)} ${t("kpi.perHour")}`
          : fmt(value, 0);
  return (
    <span className="flex h-full items-center justify-between gap-2 px-2 text-12">
      <span className="truncate text-muted-foreground">{t(`timeline.track.${kpi}`)}</span>
      <span
        className="min-w-10 shrink-0 text-end font-mono text-fg tnum"
        data-handle={`timeline:kpi:${kpi}`}
      >
        {shown}
      </span>
    </span>
  );
}

function BlockLabel({ id, name }: { id: string; name: string }) {
  const state = useBlockLive(id, (b) => b.state);
  const selected = useUi((s) => s.selection.includes(id));
  return (
    <Pressable
      variant="bare"
      title={name}
      aria-pressed={selected}
      data-handle={`timeline:label:${id}`}
      className={cx(
        "flex h-full w-full items-center justify-start gap-1.5 px-2 text-12",
        selected ? "bg-accent-soft text-fg" : "text-muted-foreground hover:bg-hover hover:text-fg",
      )}
      onClick={(e) => {
        const ui = useUi.getState();
        if (e.shiftKey || e.metaKey) ui.toggleSelected(id);
        else ui.select([id]);
      }}
    >
      {state ? (
        <StatusDot state={state} label={t(`state.${state}`)} />
      ) : (
        <span className="size-2.5 shrink-0" />
      )}
      <span className="truncate">{name}</span>
    </Pressable>
  );
}
