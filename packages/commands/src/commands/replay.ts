import {
  boundPaths,
  byKind,
  type KindTable,
  type Layout,
  type ModelObject,
  type MotionLog,
  type RunManifest,
  TorvelError,
} from "@torvel/contracts";
import { createSimulation, DEFAULT_HISTORY, DEFAULT_MOTION } from "@torvel/engine";
import { planRun, scenarioName } from "@torvel/model";
import { RunId, writeFileAtomic } from "@torvel/persistence";
import { type ReplayData, type ReplayObject, type ReplayRole, replayHtml } from "@torvel/replay";
import { z } from "zod";
import { defineCommand, needsProject } from "../command.ts";
import type { Session } from "../session.ts";
import { currentFiles } from "./shared.ts";

/** How the player draws each kind; a new kind fails to compile here until it has a role. */
const ROLE: KindTable<ModelObject, ReplayRole> = {
  source: () => "source",
  tableSource: () => "source",
  sink: () => "sink",
  queue: () => "queue",
  storage: () => "queue",
  gate: () => "queue",
  batch: () => "queue",
  match: () => "queue",
  seize: () => "queue",
  delay: () => "station",
  processor: () => "station",
  assemble: () => "station",
  split: () => "station",
  unbatch: () => "station",
  transportLink: () => "transport",
  conveyor: () => "transport",
  transfer: () => "station",
  fleetTransport: () => "transport",
  rack: () => "queue",
  pickTour: () => "station",
  crane: () => "transport",
  jib: () => "transport",
  lift: () => "transport",
  resourcePool: () => "resource",
  fleet: () => "resource",
  railYard: () => "resource",
  train: () => "resource",
  railTransport: () => "transport",
  router: () => "other",
  assign: () => "other",
  release: () => "other",
  measureStart: () => "other",
  measureEnd: () => "other",
  bulkSupply: () => "source",
  tank: () => "queue",
  pipe: () => "transport",
  valve: () => "other",
  blender: () => "station",
  bulkDrain: () => "sink",
  filler: () => "station",
  discharger: () => "station",
};

const FLOOR_MARGIN_M = 2;

/** The floor rectangle holding every placed object, route and area, with a margin. */
function floorOf(layout: Layout, objects: readonly ReplayObject[]): ReplayData["floor"] {
  const xs: number[] = [];
  const ys: number[] = [];
  const add = (x: number, y: number, reach = 0) => {
    xs.push(x - reach, x + reach);
    ys.push(y - reach, y + reach);
  };
  for (const o of objects) {
    const p = o.placement;
    // Half the diagonal bounds the footprint at any rotation.
    if (p) add(p.x, p.y, Math.sqrt(p.width * p.width + p.depth * p.depth) / 2);
  }
  for (const path of boundPaths(layout)) for (const pt of path.points) add(pt.x, pt.y);
  for (const a of layout.editor?.areas ?? []) {
    add(a.x, a.y);
    add(a.x + a.width, a.y + a.depth);
  }
  if (layout.editor) {
    add(0, 0);
    add(layout.editor.floor.width, layout.editor.floor.depth);
  }
  if (xs.length === 0) return { x: 0, y: 0, width: 20, depth: 20 };
  const x = Math.min(...xs) - FLOOR_MARGIN_M;
  const y = Math.min(...ys) - FLOOR_MARGIN_M;
  return {
    x,
    y,
    width: Math.max(...xs) + FLOOR_MARGIN_M - x,
    depth: Math.max(...ys) + FLOOR_MARGIN_M - y,
  };
}

const clock = (ms: number) => {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}`;
};

/** The replay of one replication: the run's model re-run with motion recording, same seed. */
function replayOf(
  session: Session,
  run: { readonly runId: RunId; readonly manifest: RunManifest },
  replication: number,
  window: { readonly fromMs: number; readonly toMs?: number | undefined },
): { data: ReplayData; motion: MotionLog } {
  const { project, layout } = currentFiles(session);
  const { manifest } = run;
  const seed = manifest.seeds[replication];
  if (seed === undefined) {
    throw new TorvelError(
      "invalid_input",
      `Run ${run.runId} has ${manifest.seeds.length} replication(s); replication counts from 0.`,
    );
  }
  const planned = planRun(project, {
    scenario: manifest.scenario,
    settings: manifest.settings,
    layout,
  });
  if (!planned.ok || planned.plan.manifest.modelHash !== manifest.modelHash) {
    throw new TorvelError(
      "conflict",
      `The model changed since run ${run.runId}, so a replay would not show that run. Run the scenario again (simulation.start) and export the new run.`,
    );
  }
  const { horizon, warmup } = planned.plan.settings;
  const toMs = Math.min(window.toMs ?? horizon, horizon);
  if (window.fromMs >= toMs) {
    throw new TorvelError("invalid_input", `fromMs must be before toMs (${toMs} ms).`);
  }
  const sim = createSimulation(planned.plan.engineModel, {
    seed,
    horizon,
    warmup,
    history: DEFAULT_HISTORY,
    motion: DEFAULT_MOTION,
  });
  sim.advanceTo(toMs);
  const motion = sim.motion({ fromMs: window.fromMs, toMs });
  const byId = new Map(project.model.objects.map((o) => [o.id as string, o]));
  const objects: ReplayObject[] = motion.objects.map((id) => {
    const o = byId.get(id);
    const p = layout.objects[id];
    return {
      id,
      name: o?.name ?? id,
      role: o ? byKind(ROLE, o) : "other",
      placement: p
        ? {
            x: p.x,
            y: p.y,
            rotation: p.rotation,
            width: p.size.width,
            depth: p.size.depth,
            height: p.size.height,
          }
        : null,
    };
  });
  const index = new Map(motion.objects.map((id, i) => [id as string, i]));
  const walks = motion.walks;
  const place = (i: number) => index.get((walks?.places[i] ?? "") as string) ?? -1;
  const data: ReplayData = {
    title: project.name,
    subtitle: `${scenarioName(project, manifest.scenario)} · seed ${seed} · replication ${replication + 1} of ${manifest.seeds.length} · ${clock(window.fromMs)} to ${clock(toMs)} h`,
    fromMs: window.fromMs,
    toMs,
    floor: floorOf(layout, objects),
    objects,
    paths: boundPaths(layout).flatMap((p) => {
      const o = index.get(p.transportLink);
      return o === undefined ? [] : [{ object: o, points: p.points }];
    }),
    areas: (layout.editor?.areas ?? []).map((a) => ({
      name: a.name,
      x: a.x,
      y: a.y,
      width: a.width,
      depth: a.depth,
    })),
    stays: {
      entity: motion.entity,
      object: motion.object,
      inMs: motion.inMs,
      doneMs: motion.doneMs,
      outMs: motion.outMs,
    },
    walks: {
      from: walks ? walks.from.map(place) : [],
      to: walks ? walks.to.map(place) : [],
      startMs: walks?.startMs ?? [],
      endMs: walks?.endMs ?? [],
    },
    complete: motion.complete,
  };
  return { data, motion };
}

export const replayExport = defineCommand({
  name: "replay.export",
  title: "Export replay",
  use: "Use when the user wants to show a run moving (a meeting, a review): one HTML file that plays it back offline.",
  description:
    "Writes one self-contained HTML file that plays back one replication of a finished run on the floor plan, top down or in 3D, with play, pause, seek and speed; it opens offline from the file and can record itself to WebM in the browser. The run's scenario is re-run with its seed and motion recording, so the model must be unchanged since the run (else conflict). fromMs/toMs narrow the window to keep long runs small.",
  scope: "export",
  effects: { destructive: true, idempotent: true, openWorld: true },
  ui: { label: "Export Replay", icon: "play" },
  enabled: needsProject,
  input: {
    runId: RunId.describe("Run id (from simulation.start with wait, or results.list)."),
    replication: z.number().int().min(0).default(0).describe("Which replication, from 0."),
    fromMs: z.number().int().min(0).default(0).describe("Start of the window, ms of model time."),
    toMs: z
      .number()
      .int()
      .positive()
      .optional()
      .describe("End of the window, ms of model time; default the horizon."),
    path: z.string().min(1).describe("Where to write the .html file."),
  },
  output: z
    .object({
      path: z.string(),
      bytes: z.number().int(),
      stays: z.number().int(),
      walks: z.number().int(),
      fromMs: z.number().int(),
      toMs: z.number().int(),
      /** False when the run moved more than the motion bound keeps; later arrivals are missing. */
      complete: z.boolean(),
      /** Objects with no place on the floor plan: entities in them are not drawn. */
      unplaced: z.array(z.string()),
    })
    .strict(),
  examples: [
    {
      title: "Replay the first replication",
      input: { runId: "run_20261202120000000_a1b2c3", path: "./replay.html" },
    },
    {
      title: "Ten minutes of the second replication",
      input: {
        runId: "run_20261202120000000_a1b2c3",
        replication: 1,
        fromMs: 3_600_000,
        toMs: 4_200_000,
        path: "./jam.html",
      },
    },
  ],
  handler: async (input, { session, actor }) => {
    const run = await session.getRun(input.runId);
    const { data, motion } = replayOf(session, run, input.replication, input);
    const html = replayHtml(data);
    const path = session.resolvePath(actor, input.path);
    await writeFileAtomic(path, html);
    return {
      path,
      bytes: Buffer.byteLength(html),
      stays: motion.id.length,
      walks: motion.walks?.id.length ?? 0,
      fromMs: data.fromMs,
      toMs: data.toMs,
      complete: data.complete,
      unplaced: data.objects
        .filter((o) => o.placement === null && o.role !== "other")
        .map((o) => o.name),
    };
  },
});
