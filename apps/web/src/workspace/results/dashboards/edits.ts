import type { Dashboard, DashboardInput } from "@torvel/contracts";
import { t } from "../../../locales/t.ts";

/**
 * Dashboard edits as whole new dashboards: each is sent with results.dashboard_set, so one edit is
 * one server transaction and one undo step.
 */

export type Item = Dashboard["items"][number];
export type Chart = Item["chart"];
export type Axes = NonNullable<Item["axes"]>;

/** A chart as the dialog saves it; a blank title names the chart after what it draws. */
export interface ChartDraft {
  readonly chart: Chart;
  readonly title: string;
  readonly axes: Axes | undefined;
}

const parts = (draft: ChartDraft) => ({
  chart: draft.chart,
  ...(draft.title.trim() === "" ? {} : { title: draft.title.trim() }),
  ...(draft.axes === undefined ? {} : { axes: draft.axes }),
});

const WIDE: ReadonlySet<Chart["kind"]> = new Set(["timePlot", "bar", "stacked"]);

const input = (d: Dashboard, items: readonly Item[]): DashboardInput => ({
  id: d.id,
  name: d.name,
  items: [...items],
});

/** The first `prefix_n` (n from 1) none of `taken` uses. */
function freeId(prefix: string, taken: ReadonlySet<string>): string {
  for (let n = 1; ; n++) if (!taken.has(`${prefix}_${n}`)) return `${prefix}_${n}`;
}

export function newDashboard(existing: readonly Dashboard[]): DashboardInput {
  const id = freeId("dashboard", new Set(existing.map((d) => d.id)));
  return { id, name: t("dashboards.newName", { n: id.slice("dashboard_".length) }), items: [] };
}

/**
 * Adds a chart at the end: time plots, stacked plots and bars across the whole width, other
 * charts one column.
 */
export function withChart(d: Dashboard, draft: ChartDraft): DashboardInput {
  const id = freeId("chart", new Set(d.items.map((i) => i.id)));
  const width = WIDE.has(draft.chart.kind) ? 3 : 1;
  return input(d, [...d.items, { id, width, ...parts(draft) }]);
}

/** Replaces what one chart draws, its title and axes; it keeps its place and width. */
export function withEdited(d: Dashboard, itemId: string, draft: ChartDraft): DashboardInput {
  return input(
    d,
    d.items.map((i) => (i.id === itemId ? { id: i.id, width: i.width, ...parts(draft) } : i)),
  );
}

export function withWidth(d: Dashboard, itemId: string, width: 1 | 2 | 3): DashboardInput {
  return input(
    d,
    d.items.map((i) => (i.id === itemId ? { ...i, width } : i)),
  );
}

/** Moves a chart one place earlier (-1) or later (1); at either end it stays. */
export function moved(d: Dashboard, itemId: string, by: -1 | 1): DashboardInput {
  const from = d.items.findIndex((i) => i.id === itemId);
  const to = from + by;
  const items = [...d.items];
  const [item] = items.splice(from, 1);
  if (item === undefined || to < 0 || to > items.length) return input(d, d.items);
  items.splice(to, 0, item);
  return input(d, items);
}

export function withoutChart(d: Dashboard, itemId: string): DashboardInput {
  return input(
    d,
    d.items.filter((i) => i.id !== itemId),
  );
}

/** "Queue length" → "queue_length": a dataset id the name reads as, free in the model. */
export function datasetIdOf(name: string, taken: ReadonlySet<string>): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 56);
  const base = /^[a-z]/.test(slug) ? slug : `d_${slug || "dataset"}`;
  return taken.has(base) ? freeId(base, taken) : base;
}
