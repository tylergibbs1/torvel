import { AbmLivelockError } from "@torvel/abm";
import { RunWarning, ScenarioRef, TorvelError, TrackLog } from "@torvel/contracts";
import {
  HybridIssue,
  HybridModel,
  type HybridModelInput,
  type HybridResult,
  prepareHybrid,
  runHybridModel,
} from "@torvel/hybrid";
import { planRun } from "@torvel/model";
import { z } from "zod";
import { defineCommand, needsProject } from "../command.ts";
import { drawnMovement } from "../movement-run.ts";
import type { Session } from "../session.ts";

/** For the production-line sample: SD demand (parts an hour, growing 10 % a day) drives its source `src_raw` over the 168 h run. */
const DEMAND: HybridModelInput = {
  sd: {
    time: { start: 0, stop: 168, dt: 0.25, units: "hour" },
    stocks: [{ name: "Demand", initial: 10, inflows: ["growth"], units: "orders/hour" }],
    flows: [{ name: "growth", equation: "Demand * 0.1 / 24", units: "orders/hour/hour" }],
  },
  couplings: [{ kind: "arrivals", source: "src_raw", rate: "Demand" }],
};

/**
 * For the site-entrance sample: trucks that turn into the site off the main road become
 * arrivals at the dock, and every truck that leaves the dock drives out through the junction.
 */
const TRUCKS: HybridModelInput = {
  couplings: [
    { kind: "vehicleArrivals", road: "site-in", source: "src_trucks" },
    { kind: "vehicleDepartures", sink: "sink_away", vehicles: "outbound-trucks" },
  ],
};

/** Plans the open project's scenario and checks the hybrid model against it. */
function prepare(session: Session, given: HybridModel | undefined, scenario: ScenarioRef) {
  const { project, layout, dynamics } = session.runFiles();
  const model = given ?? dynamics.model;
  const planned = planRun(project, { scenario, layout });
  if (!planned.ok) {
    throw new TorvelError(
      "validation_failed",
      `The process model has ${planned.issues.length} validation error(s). First: ${planned.issues[0]?.message}`,
      planned.issues,
    );
  }
  const { horizon, warmup, seeds } = planned.plan.settings;
  return {
    prepared: prepareHybrid(model, planned.plan.engineModel, horizon, drawnMovement(layout)),
    horizon,
    warmup,
    seed: seeds[0] ?? 1,
  };
}

const Check = z.object({ ok: z.boolean(), issues: z.array(HybridIssue) }).strict();

export const hybridValidate = defineCommand({
  name: "hybrid.validate",
  title: "Check hybrid model",
  use: "Use before hybrid.run to list every problem joining a system dynamics or agent-based model to the open project.",
  description:
    "Checks a hybrid model (default: the project's own, from dynamics.get) against the open project's scenario: the sd and abm parts, their stop times (each must equal the project's run horizon), and every coupling (driven sources exist and are driven once, rates are sd variables, measures feed sd parameters, agents release only into agentSource sources, movement couplings name drawn service areas, walker sources, road ends and vehicle sources of the project's layout). ok is true when there are no issues.",
  scope: "read",
  enabled: needsProject,
  ui: { label: "Check Hybrid Model", icon: "check" },
  input: { model: HybridModel.optional(), scenario: ScenarioRef.default("baseline") },
  output: Check,
  examples: [
    { title: "Demand-driven arrivals", input: { model: DEMAND } },
    { title: "Trucks through the site entrance", input: { model: TRUCKS } },
  ],
  handler: ({ model, scenario }, { session }) => {
    const { prepared } = prepare(session, model, scenario);
    return prepared.ok ? { ok: true, issues: [] } : { ok: false, issues: [...prepared.issues] };
  },
});

const ByState = z.record(z.string(), z.record(z.string(), z.number()));

const AbmTrackOut = z
  .object({
    log: TrackLog,
    states: z.array(z.string()),
    extent: z.object({ width: z.number(), height: z.number() }).strict(),
  })
  .strict();

const Trips = z
  .object({ in: z.number().int(), out: z.number().int(), meanTripS: z.number() })
  .strict();
const Linked = z
  .object({
    served: z
      .record(z.string(), z.number().int())
      .describe("Walkers each service area handed to the process."),
    staff: z
      .record(z.string(), z.number().int())
      .describe("Units each staffed pool had at the end."),
    delivered: z
      .record(z.string(), z.number().int())
      .describe("Vehicles each road delivered to the process."),
    sent: z
      .record(z.string(), z.number().int())
      .describe("Vehicles each source sent as entities left."),
    walkers: Trips.nullable(),
    vehicles: Trips.nullable(),
  })
  .strict()
  .describe("Walkers and vehicles joined to the process; null when no coupling links them.");

export const hybridRun = defineCommand({
  name: "hybrid.run",
  title: "Run hybrid model",
  use: "Use to run the open project together with a system dynamics or agent-based model that drives it or reads it.",
  description:
    "Runs the open project's scenario with the sd and abm parts (default: the project's own dynamics) and the walkers and vehicles its movement couplings link, on one clock (docs/hybrid-time.md), once per replication (seeds seed, seed + 1, ...; default the project's first seed). Each run reports the process KPIs, warnings (a loop left blocked to the end because the coupled model could resize part of it), the entities the couplings created per driven source, the sd final values, the agents' final states and, when walkers or vehicles are linked, what crossed each link and how many walked or drove. first holds the first run's sd series and agent counts over time; track: true adds first.abm.track, every agent's position and state at each sample (positions in environment units, lanes indexing states) for playback on a floor. Fails with validation_failed when hybrid.validate would list issues, and livelock when parts keep waking each other at one instant.",
  scope: "run",
  enabled: needsProject,
  effects: { destructive: false, idempotent: true, openWorld: false },
  ui: { label: "Run Hybrid Model", icon: "play" },
  input: {
    /** Default: the project's own dynamics (dynamics.get). */
    model: HybridModel.optional(),
    scenario: ScenarioRef.default("baseline"),
    seed: z.number().int().min(0).max(4_294_967_295).optional(),
    replications: z.number().int().min(1).max(100).default(1),
    points: z.number().int().min(2).max(2000).default(121),
    track: z.boolean().default(false),
  },
  output: z
    .object({
      runs: z.array(
        z
          .object({
            seed: z.number().int(),
            process: z
              .object({
                arrivals: z.number().int(),
                completions: z.number().int(),
                throughputPerHour: z.number().nullable(),
                meanWip: z.number().nullable(),
              })
              .strict(),
            driven: z.record(z.string(), z.number().int()),
            sd: z.record(z.string(), z.number()).nullable(),
            abm: ByState.nullable(),
            movement: Linked.nullable(),
            warnings: z
              .array(RunWarning)
              .describe(
                "What the numbers alone do not show. openLoop: a loop of waits still blocked at the end, not stopped as a deadlock only because the coupled model could resize part of it; message says which loop, since when and what.",
              ),
          })
          .strict(),
      ),
      first: z
        .object({
          sd: z
            .object({
              times: z.array(z.number()),
              series: z.record(z.string(), z.array(z.number())),
            })
            .nullable(),
          abm: z
            .object({
              times: z.array(z.number()),
              counts: z.record(z.string(), z.record(z.string(), z.array(z.number()))),
              track: AbmTrackOut.optional(),
            })
            .nullable(),
        })
        .strict(),
    })
    .strict(),
  examples: [
    { title: "Demand-driven arrivals, 3 seeds", input: { model: DEMAND, replications: 3 } },
  ],
  handler: (input, { session }) => {
    const { prepared, horizon, warmup, seed } = prepare(session, input.model, input.scenario);
    if (!prepared.ok) {
      const shown = prepared.issues.slice(0, 10).map((i) => `${i.path}: ${i.message}`);
      throw new TorvelError(
        "validation_failed",
        `The hybrid model has ${prepared.issues.length} problem(s): ${shown.join("; ")}`,
      );
    }
    const base = input.seed ?? seed;
    const results: HybridResult[] = [];
    for (let k = 0; k < input.replications; k++) {
      try {
        results.push(
          runHybridModel(prepared.prepared, {
            seed: base + k,
            horizon,
            warmup,
            points: input.points,
            track: input.track && k === 0,
          }),
        );
      } catch (err) {
        if (err instanceof AbmLivelockError) throw new TorvelError("livelock", err.message);
        throw err;
      }
    }
    const first = results[0];
    return {
      runs: results.map((r) => ({
        seed: r.seed,
        process: {
          arrivals: r.process.system.arrivals,
          completions: r.process.system.completions,
          throughputPerHour: r.process.system.throughputPerHour,
          meanWip: r.process.system.wip.mean,
        },
        driven: r.driven,
        warnings: r.process.warnings ?? [],
        sd: r.sd?.final ?? null,
        abm: r.abm?.final ?? null,
        movement: r.movement
          ? {
              served: r.movement.served,
              staff: r.movement.staff,
              delivered: r.movement.delivered,
              sent: r.movement.sent,
              walkers: r.movement.pedestrians
                ? {
                    in: r.movement.pedestrians.spawned,
                    out: r.movement.pedestrians.exited,
                    meanTripS: r.movement.pedestrians.travelTimeS.mean,
                  }
                : null,
              vehicles: r.movement.traffic
                ? {
                    in: r.movement.traffic.entered,
                    out: r.movement.traffic.exited,
                    meanTripS: r.movement.traffic.travelTimeS.mean,
                  }
                : null,
            }
          : null,
      })),
      first: {
        sd: first?.sd ? { times: first.sd.times, series: first.sd.series } : null,
        abm: first?.abm
          ? {
              times: first.abm.times,
              counts: first.abm.counts,
              ...(first.abm.track === undefined
                ? {}
                : {
                    track: {
                      ...first.abm.track,
                      states: [...first.abm.track.states],
                      extent: { ...first.abm.track.extent },
                    },
                  }),
            }
          : null,
      },
    };
  },
});
