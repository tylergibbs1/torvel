import { z } from "zod";
import { DatasetId } from "./analysis.ts";
import { MetricRef } from "./experiment-terms.ts";

// Dashboards: charts of datasets and metrics a user arranges in Results, saved in project.json
// outside the model (so arranging them never changes a model hash) and drawn the same way in
// HTML reports.

const slug = (what: string) =>
  z
    .string()
    .regex(
      /^[a-z][a-z0-9_]{0,63}$/,
      `${what} must be a lowercase slug: a letter, then letters, digits or "_" (max 64 chars)`,
    );

export const DashboardItemId = slug("Dashboard item id");

export const DashboardId = slug("Dashboard id").brand<"DashboardId">();
export type DashboardId = z.infer<typeof DashboardId>;

export const MAX_DASHBOARDS = 12;
const MAX_DASHBOARD_ITEMS = 24;

/**
 * What one tile draws: a KPI (a metric's mean and interval), a time plot of up to six datasets,
 * a histogram of one dataset's values, bars of up to twelve metrics, two to six datasets stacked
 * over time, or one dataset against another at the same instants.
 */
const DashboardChart = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("kpi"), metric: MetricRef }).strict(),
  z.object({ kind: z.literal("timePlot"), datasets: z.array(DatasetId).min(1).max(6) }).strict(),
  z
    .object({
      kind: z.literal("histogram"),
      dataset: DatasetId,
      bins: z.number().int().min(5).max(60).default(20),
    })
    .strict(),
  z.object({ kind: z.literal("bar"), metrics: z.array(MetricRef).min(1).max(12) }).strict(),
  z.object({ kind: z.literal("stacked"), datasets: z.array(DatasetId).min(2).max(6) }).strict(),
  z
    .object({ kind: z.literal("scatter"), x: DatasetId, y: DatasetId })
    .strict()
    .refine((c) => c.x !== c.y, "x and y must be different datasets"),
]);

/** Axis titles and a fixed value range; unset parts follow the data. */
const DashboardAxes = z
  .object({
    xTitle: z.string().trim().min(1).max(60).optional(),
    yTitle: z.string().trim().min(1).max(60).optional(),
    yMin: z.number().finite().optional(),
    yMax: z.number().finite().optional(),
  })
  .strict()
  .refine((a) => a.yMin === undefined || a.yMax === undefined || a.yMin < a.yMax, {
    message: "yMin must be below yMax",
    path: ["yMax"],
  });

/** A tile: its chart and how many of the dashboard's three columns it spans. Order is reading order. */
export const DashboardItem = z
  .object({
    id: DashboardItemId,
    title: z.string().trim().min(1).max(120).optional(),
    width: z.union([z.literal(1), z.literal(2), z.literal(3)]).default(1),
    chart: DashboardChart,
    axes: DashboardAxes.optional(),
  })
  .strict()
  .refine((i) => i.axes === undefined || (i.chart.kind !== "kpi" && i.chart.kind !== "bar"), {
    message: "Only charts drawn on axes (time plots, histograms, stacked and scatter) take axes",
    path: ["axes"],
  });
export type DashboardItemInput = z.input<typeof DashboardItem>;

export const Dashboard = z
  .object({
    id: DashboardId,
    name: z.string().trim().min(1).max(120),
    items: z.array(DashboardItem).max(MAX_DASHBOARD_ITEMS),
  })
  .strict()
  .superRefine((d, ctx) => {
    const seen = new Set<string>();
    d.items.forEach((item, i) => {
      if (seen.has(item.id))
        ctx.addIssue({
          code: "custom",
          path: ["items", i, "id"],
          message: `duplicate item id "${item.id}"`,
        });
      seen.add(item.id);
    });
  });
export type Dashboard = z.infer<typeof Dashboard>;
export type DashboardInput = z.input<typeof Dashboard>;
