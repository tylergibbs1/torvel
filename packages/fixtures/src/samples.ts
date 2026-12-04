import { type Layout, type Project, TorvelError } from "@torvel/contracts";
import { DynamicsDocument, emptyDynamics } from "@torvel/hybrid";
import { parseLayout, parseProject } from "@torvel/model";
import demandDynamics from "../samples/demand-line/dynamics.json" with { type: "json" };
import demandLayout from "../samples/demand-line/layout.json" with { type: "json" };
import demandProject from "../samples/demand-line/project.json" with { type: "json" };
import productionLayout from "../samples/production-line/layout.json" with { type: "json" };
import productionProject from "../samples/production-line/project.json" with { type: "json" };
import shiftDynamics from "../samples/shift-change/dynamics.json" with { type: "json" };
import shiftLayout from "../samples/shift-change/layout.json" with { type: "json" };
import shiftProject from "../samples/shift-change/project.json" with { type: "json" };
import siteDynamics from "../samples/site-entrance/dynamics.json" with { type: "json" };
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

interface RawSample {
  readonly project: unknown;
  readonly layout: unknown;
  /** `dynamics.json`, or null when the sample has none. */
  readonly dynamics: unknown;
}

const RAW: Record<SampleName, RawSample> = {
  "production-line": { project: productionProject, layout: productionLayout, dynamics: null },
  warehouse: { project: warehouseProject, layout: warehouseLayout, dynamics: null },
  "shift-change": { project: shiftProject, layout: shiftLayout, dynamics: shiftDynamics },
  "site-entrance": { project: siteProject, layout: siteLayout, dynamics: siteDynamics },
  "demand-line": { project: demandProject, layout: demandLayout, dynamics: demandDynamics },
};

export interface Sample {
  readonly project: Project;
  readonly layout: Layout;
  readonly dynamics: DynamicsDocument;
}

/** The folder holding every bundled sample; nothing may save into it (tests read it). */
export const SAMPLES_DIR = new URL("../samples/", import.meta.url);

/** Parses a bundled sample project (the files under `samples/<name>/`). */
export function loadSample(name: SampleName): Sample {
  const raw = RAW[name];
  const project = parseProject(raw.project);
  const layout = parseLayout(raw.layout);
  const dynamics = raw.dynamics === null ? null : DynamicsDocument.safeParse(raw.dynamics);
  if (!project.ok || !layout.ok || dynamics?.success === false) {
    const issues = [...(project.ok ? [] : project.issues), ...(layout.ok ? [] : layout.issues)];
    throw new TorvelError("invalid_input", `Sample ${name} is invalid`, issues);
  }
  return {
    project: project.value,
    layout: layout.value,
    dynamics: dynamics?.data ?? emptyDynamics(),
  };
}

/** Raw JSON of a sample, as it would be read from disk. */
export function rawSample(name: SampleName): RawSample {
  return RAW[name];
}
