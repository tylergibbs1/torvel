import { type Layout, type Project, TorvelError } from "@torvel/contracts";
import { parseLayout, parseProject } from "@torvel/model";
import demandLayout from "../samples/demand-line/layout.json" with { type: "json" };
import demandProject from "../samples/demand-line/project.json" with { type: "json" };
import productionLayout from "../samples/production-line/layout.json" with { type: "json" };
import productionProject from "../samples/production-line/project.json" with { type: "json" };
import shiftLayout from "../samples/shift-change/layout.json" with { type: "json" };
import shiftProject from "../samples/shift-change/project.json" with { type: "json" };
import siteLayout from "../samples/site-entrance/layout.json" with { type: "json" };
import siteProject from "../samples/site-entrance/project.json" with { type: "json" };
import warehouseLayout from "../samples/warehouse/layout.json" with { type: "json" };
import warehouseProject from "../samples/warehouse/project.json" with { type: "json" };

export const SAMPLE_NAMES = [
  "production-line",
  "warehouse",
  "shift-change",
  "site-entrance",
  "demand-line",
] as const;
export type SampleName = (typeof SAMPLE_NAMES)[number];

const RAW: Record<SampleName, { project: unknown; layout: unknown }> = {
  "production-line": { project: productionProject, layout: productionLayout },
  warehouse: { project: warehouseProject, layout: warehouseLayout },
  "shift-change": { project: shiftProject, layout: shiftLayout },
  "site-entrance": { project: siteProject, layout: siteLayout },
  "demand-line": { project: demandProject, layout: demandLayout },
};

export interface Sample {
  readonly project: Project;
  readonly layout: Layout;
}

/** The folder holding every bundled sample; nothing may save into it (tests read it). */
export const SAMPLES_DIR = new URL("../samples/", import.meta.url);

/** Parses a bundled sample project (the files under `samples/<name>/`). */
export function loadSample(name: SampleName): Sample {
  const raw = RAW[name];
  const project = parseProject(raw.project);
  const layout = parseLayout(raw.layout);
  if (!project.ok || !layout.ok) {
    const issues = [...(project.ok ? [] : project.issues), ...(layout.ok ? [] : layout.issues)];
    throw new TorvelError("invalid_input", `Sample ${name} is invalid`, issues);
  }
  return { project: project.value, layout: layout.value };
}

/** Raw JSON of a sample, as it would be read from disk. */
export function rawSample(name: SampleName): { project: unknown; layout: unknown } {
  return RAW[name];
}
