import type { ComparisonFamily } from "@torvel/contracts";
import {
  hatchBackground,
  inkOn,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@torvel/ui";
import { type CSSProperties, useMemo } from "react";
import { source } from "../../data/source.ts";
import type { ExperimentResults, KpiDefinition, Scenario } from "../../data/types.ts";
import { fmt } from "../../lib/format.ts";
import { deltaUnit, quantity, signedInterval } from "../../lib/quantity.ts";
import { type Comparison, estimate } from "../../lib/stats.ts";
import { t } from "../../locales/t.ts";
import { useDoc, useModel } from "../../state/model-store.ts";
import {
  comparisons,
  gridLargest,
  type TileFill,
  tileFill,
  verdictSwatch,
} from "../results/heat.ts";
import { familyText, levelText } from "../results/judgement.ts";
import { type Grid, type GridArm, type GridTile, sweepGrid } from "./grid.ts";
import { parameterName, parameterRows } from "./parameter-rows.ts";

/**
 * The experiment's objective (or first KPI) over the two parameters its scenarios sweep, as a
 * heatmap of each point's paired difference against the baseline. Renders nothing unless the
 * scenarios form a two-parameter grid.
 */
export function SweepHeatmap({ results }: { results: ExperimentResults }) {
  const name = (id: string) => results.scenarios.find((s) => s.scenario === id)?.name ?? id;
  const project = useModel((s) => s.project);
  const doc = useDoc();
  const kpi = results.kpis.find((k) => k.objective !== null) ?? results.kpis[0];
  const grid = useMemo(() => {
    const [base] = results.scenarios;
    if (!kpi || !base) return null;
    const scenarios = results.scenarios.map((r) =>
      project.scenarios.find((s) => s.id === r.scenario),
    );
    if (scenarios.some((s) => s === undefined)) return null;
    const rows = parameterRows(scenarios as Scenario[], (o, p) => source.parameterValue(doc, o, p));
    // The same Holm family as the KPI table: every candidate compared on this KPI.
    const judged = comparisons(results, kpi);
    return sweepGrid(
      rows,
      results.scenarios.map((s) => s.scenario),
      results.scenarios.map(
        (s, i): GridArm =>
          i === 0
            ? { role: "baseline", scenario: s.scenario, mean: estimate(s.values[kpi.key]) }
            : {
                role: "candidate",
                scenario: s.scenario,
                mean: estimate(s.values[kpi.key]),
                comparison: judged[i - 1] as Comparison,
                feasibility: s.feasibility,
              },
      ),
    );
  }, [results, project, doc, kpi]);
  if (!grid || !kpi) return null;
  return (
    <GridHeatmap
      grid={grid}
      kpi={kpi}
      name={name}
      objectName={(id) => doc.blocks[id]?.name ?? id}
    />
  );
}

/** What a tile says in words: its mean, and against the baseline what the comparison found. */
function tileValue(tile: GridTile, kpi: KpiDefinition): string {
  switch (tile.kind) {
    case "notRun":
      return t("results.grid.missing");
    case "infeasible":
      return t("results.grid.infeasibleValue", {
        mean: quantity(tile.mean.mean, kpi.unit, kpi.decimals),
      });
    case "baseline":
      return t("results.grid.baselineValue", {
        mean: quantity(tile.mean.mean, kpi.unit, kpi.decimals),
      });
    case "candidate": {
      const d = tile.comparison.difference;
      const mean = quantity(tile.mean.mean, kpi.unit, kpi.decimals);
      const interval = signedInterval(d.mean, d.half, deltaUnit(kpi.unit), kpi.decimals);
      if (d.judged === null) return t("results.grid.untested", { mean, interval });
      return t(
        `results.grid.${tile.comparison.kind === "verdict" ? tile.comparison.verdict : "difference"}`,
        { mean, interval, level: levelText(d.judged.level) },
      );
    }
  }
}

function tileStyle(fill: TileFill): CSSProperties {
  switch (fill.kind) {
    case "ramp":
      return { background: fill.colour, color: inkOn(fill.colour) };
    case "hatch":
      return { background: hatchBackground() };
    case "neutral":
    case "baseline":
    case "empty":
      return {};
  }
}

const TILE_CLASS: Record<TileFill["kind"], string> = {
  ramp: "",
  neutral: "bg-surface-3 text-foreground",
  baseline: "bg-surface-3 text-foreground ring-1 ring-foreground ring-inset",
  hatch: "text-muted-foreground",
  empty: "border border-dashed border-line-strong text-faint",
};

function GridHeatmap({
  grid,
  kpi,
  name,
  objectName,
}: {
  grid: Grid;
  kpi: KpiDefinition;
  name: (id: string) => string;
  objectName: (id: string) => string;
}) {
  const xLabel = parameterName(objectName(grid.x.object), grid.x.parameter);
  const yLabel = parameterName(objectName(grid.y.object), grid.y.parameter);
  const largest = gridLargest(grid);
  const fills = grid.tiles.map((row) => row.map((tile) => tileFill(tile, largest)));
  const title = t("results.grid.title", { kpi: kpi.label });
  return (
    <section
      aria-labelledby="sweep-grid"
      className="flex flex-col gap-2"
      data-handle="results:sweep-heatmap"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h3 id="sweep-grid" className="text-13 font-medium">
          {title}
        </h3>
        <GridLegend kpi={kpi} fills={fills.flat()} family={gridFamily(grid)} />
      </div>
      <div className="surface-card p-3">
        <Table className="w-full table-fixed border-separate border-spacing-1" aria-label={title}>
          <TableHeader>
            <TableRow className="border-0 hover:bg-transparent">
              <TableHead className="h-6 w-36 px-1 text-11 font-normal whitespace-normal text-faint">
                <span className="block">{yLabel}</span>
              </TableHead>
              <TableHead
                colSpan={grid.x.values.length}
                className="h-6 px-1 text-center text-11 font-normal text-faint"
              >
                {xLabel}
              </TableHead>
            </TableRow>
            <TableRow className="border-0 hover:bg-transparent">
              <TableHead className="h-6 px-1" />
              {grid.x.values.map((xv) => (
                <TableHead
                  key={xv}
                  className="h-6 px-1 text-center font-mono text-11 font-normal text-muted-foreground tnum"
                >
                  {xv}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {grid.tiles.map((row, yi) => {
              const yv = grid.y.values[yi] ?? "";
              return (
                <TableRow key={yv} className="border-0 hover:bg-transparent">
                  <TableHead
                    scope="row"
                    className="h-9 px-1 text-right font-mono text-11 font-normal text-muted-foreground tnum"
                  >
                    {yv}
                  </TableHead>
                  {row.map((tile, xi) => {
                    const xv = grid.x.values[xi] ?? "";
                    const fill = fills[yi]?.[xi] ?? ({ kind: "empty" } as const);
                    const label = t("results.grid.tile", {
                      x: xLabel,
                      xv,
                      y: yLabel,
                      yv,
                      value: tileValue(tile, kpi),
                      scenario: tile.scenario ? name(tile.scenario) : t("results.grid.missing"),
                    });
                    return (
                      <TableCell
                        key={xv}
                        title={label}
                        aria-label={label}
                        data-fill={fill.kind}
                        className={`h-9 rounded-meter p-0 text-center font-mono text-12 tnum ${TILE_CLASS[fill.kind]}`}
                        style={tileStyle(fill)}
                      >
                        {tile.kind === "notRun" ? "" : fmt(tile.mean.mean, kpi.decimals)}
                      </TableCell>
                    );
                  })}
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
    </section>
  );
}

/** Keys only for what the grid paints: better and worse ends, noise, baseline, hatch, gaps. */
/** The Holm family the grid's tiles were judged in; null when no tile could be tested. */
function gridFamily(grid: Grid): ComparisonFamily | null {
  const judged = grid.tiles
    .flat()
    .flatMap((tile) =>
      tile.kind === "candidate" && tile.comparison.difference.judged
        ? [tile.comparison.difference.judged.family]
        : [],
    );
  return judged[0] ?? null;
}

function GridLegend({
  kpi,
  fills,
  family,
}: {
  kpi: KpiDefinition;
  fills: readonly TileFill[];
  family: ComparisonFamily | null;
}) {
  const has = (kind: TileFill["kind"]) => fills.some((f) => f.kind === kind);
  const swatch = "size-3 shrink-0 rounded-meter";
  return (
    <span
      className="flex flex-wrap items-center gap-x-3 gap-y-1 text-11 text-muted-foreground"
      data-handle="results:sweep-legend"
    >
      <span className="text-faint">{t("results.grid.unit", { unit: kpi.unit })}</span>
      {family && (
        <span className="text-faint" data-handle="results:sweep-family">
          {familyText(family)}
        </span>
      )}
      {kpi.objective !== null && (
        <>
          <span className="flex items-center gap-1.5">
            <span className={swatch} style={{ background: verdictSwatch("better") }} />
            {t("results.better")}
          </span>
          <span className="flex items-center gap-1.5">
            <span className={swatch} style={{ background: verdictSwatch("worse") }} />
            {t("results.worse")}
          </span>
        </>
      )}
      <span className="flex items-center gap-1.5">
        <span className={`${swatch} bg-surface-3`} />
        {kpi.objective === null ? t("results.grid.noObjective") : t("results.grid.noise")}
      </span>
      <span className="flex items-center gap-1.5">
        <span className={`${swatch} ${TILE_CLASS.baseline}`} />
        {t("experiments.baseline")}
      </span>
      {has("hatch") && (
        <span className="flex items-center gap-1.5">
          <span className={swatch} style={{ background: hatchBackground() }} />
          {t("results.grid.infeasible")}
        </span>
      )}
      {has("empty") && (
        <span className="flex items-center gap-1.5">
          <span className={`${swatch} ${TILE_CLASS.empty}`} />
          {t("results.grid.missing")}
        </span>
      )}
    </span>
  );
}
