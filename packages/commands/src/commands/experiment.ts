import {
  ExperimentDefinition,
  ExperimentResult,
  type FactorInput,
  metricKey,
  StudyDefinition,
  TorvelError,
} from "@torvel/contracts";
import { ExperimentId } from "@torvel/persistence";
import { z } from "zod";
import { Alert, ArmExpectation, ExpectationReport } from "../checks.ts";
import { defineCommand, needsProject } from "../command.ts";
import { ConciseExperiment, conciseExperiment } from "../concise.ts";
import { checkExpectationRefs, expectedMetrics } from "../expect.ts";
import { isTerminal, type Job, JobStatus } from "../jobs.ts";
import { dashboardMetrics } from "../report-compare.ts";
import { startExperimentJob } from "../runner.ts";
import { startStudyJob } from "../study-runner.ts";
import { ResponseFormat } from "./shared.ts";

function experimentIdOf(job: Job): ExperimentId {
  if (job.experimentId === null) {
    throw new TorvelError("not_found", `${job.status.jobId} is not an experiment job`);
  }
  return job.experimentId;
}

const JobId = z.string().min(1).describe("Experiment job id from experiment.run.");

export const experimentRun = defineCommand({
  name: "experiment.run",
  title: "Run experiment",
  use: "Use to compare a baseline with one or more alternatives statistically (several replications, confidence intervals, ranking) rather than a single run.",
  description:
    "Runs a baseline against candidate scenarios (and optional grid search) with common random numbers, then reports 95% intervals, paired differences, constraint feasibility and a ranking whose verdict names a best observed arm only when its paired difference against the baseline is significant after Holm's adjustment across all candidates (family-wise error ≤ 5%; never a proven optimum; otherwise a tie or no difference). Metrics the project's dashboards show are tracked too, so its HTML report compares the arms on them. Returns a job id and the experimentId the result is stored under at once; wait: true returns after it finishes. Results via job.status or results.get with experimentId; saved projects keep them in runs/.",
  scope: "run",
  effects: { destructive: false, idempotent: false, openWorld: false },
  ui: { label: "Run Experiment", icon: "experiment", toolbar: { group: "run", order: 5 } },
  enabled: needsProject,
  input: {
    definition: ExperimentDefinition,
    wait: z
      .boolean()
      .default(false)
      .describe(
        "Return after the experiment finishes. Over MCP the call reports progress and stops the experiment if cancelled.",
      ),
    expect: z
      .array(ArmExpectation)
      .max(20)
      .optional()
      .describe(
        "KPI assertions checked when the experiment finishes, each on one arm (default the baseline), of its mean or its paired difference from the baseline. A miss is reported as an error that keeps the result.",
      ),
  },
  job: { cancel: "job.cancel" },
  output: z
    .object({
      jobId: z.string(),
      experimentId: ExperimentId,
      status: JobStatus.shape.status,
      total: z.number().int(),
      /** Model revision the experiment was planned on (unsaved edits included). */
      revision: z.number().int(),
      /** Replications the server runs at once. */
      workers: z.number().int().positive(),
      /** Present when the call passed `expect` and waited for the result. */
      expectation: ExpectationReport.nullable().optional(),
      alert: Alert.optional(),
    })
    .strict(),
  examples: [
    {
      title: "Does a second assembler raise throughput?",
      input: {
        wait: true,
        definition: {
          name: "Assembly capacity",
          horizon: { value: 8, unit: "h" },
          replications: 10,
          candidates: [
            {
              id: "cap2",
              patches: [{ objectId: "proc_assembly", path: ["capacity"], value: 2 }],
            },
          ],
          objectives: [
            { metric: { scope: "system", metric: "throughputPerHour" }, direction: "maximize" },
          ],
        },
      },
    },
  ],
  handler: async (input, { session }) => {
    const expect = input.expect ?? [];
    const { definition } = input;
    checkExpectationRefs(expect, session.requireDoc().files.project);
    const arms = new Set([definition.baseline, ...definition.candidates.map((c) => c.id)]);
    const unknownArm = expect.find((x) => x.arm !== undefined && !arms.has(x.arm));
    if (unknownArm && definition.grid === undefined) {
      throw new TorvelError(
        "invalid_input",
        `expect names arm "${unknownArm.arm}", which is neither the baseline nor a candidate (${[...arms].join(", ")}).`,
      );
    }
    // Expectations are checked on the arm summaries, so each expected metric must be summarised;
    // the dashboards' metrics are too, so the report compares the arms on them.
    const listed = new Set(definition.metrics.map(metricKey));
    const metrics = [...definition.metrics];
    for (const m of [
      ...expectedMetrics(expect),
      ...dashboardMetrics(session.requireDoc().files.project),
    ]) {
      if (listed.has(metricKey(m))) continue;
      listed.add(metricKey(m));
      metrics.push(m);
    }
    const job = startExperimentJob(session, { ...definition, metrics }, expect);
    if (input.wait) await job.done;
    return {
      jobId: job.status.jobId,
      experimentId: experimentIdOf(job),
      status: job.status.status,
      total: job.status.progress.total,
      revision: job.revision,
      workers: session.experimentExecutor.concurrency,
      ...(expect.length > 0 && input.wait
        ? { expectation: job.status.expectation, alert: job.status.alert }
        : {}),
    };
  },
});

const THROUGHPUT = { scope: "system", metric: "throughputPerHour" } as const;
const OPERATORS: FactorInput = {
  id: "operators",
  objectId: "pool_operators",
  path: ["capacity"],
  domain: { kind: "integer", min: 1, max: 6 },
};
const ASSEMBLY_STATIONS: FactorInput = {
  id: "assembly",
  objectId: "proc_assembly",
  path: ["capacity"],
  domain: { kind: "integer", min: 1, max: 4 },
};
const STUDY_RUN = { horizon: { value: 8, unit: "h" }, warmup: { value: 1, unit: "h" } } as const;

export const experimentStudy = defineCommand({
  name: "experiment.study",
  title: "Run study",
  use: "Use when the question is about many parameter values rather than a few named scenarios: sweep ranges, propagate parameter uncertainty, rank parameters by influence, find the best settings, fit parameters to observed data, or run replications until an interval is tight enough.",
  description:
    'Runs a study whose design points vary model fields (factors: objectId + path + domain) on top of a scenario, every point with the same seed list (common random numbers). method.kind: "sweep" (grid or Latin hypercube), "monteCarlo" (outer samples of uncertain factors × inner replications; output distribution and parameter-vs-noise variance split), "morris" (elementary-effects screening, μ* with bootstrap CIs), "sobol" (first-order and total indices, Saltelli design N(d+2) points, bootstrap CIs), "optimize" (CMA-ES with margin over continuous and integer factors with constraints, then Kim–Nelson ranking and selection among the best points: probability of correct selection ≥ 1−alpha outside the indifference zone), "calibrate" (ABC population Monte Carlo against observed metric values: approximate posterior, credible intervals, identifiability flag), "precision" (replications until every metric\'s 95% half-width meets a target, Law\'s sequential rule). Stored like an experiment: the result\'s study.statement states method, budget, finding and uncertainty. Returns jobId and experimentId at once; wait: true returns after it finishes. Read with job.status or results.get.',
  scope: "run",
  effects: { destructive: false, idempotent: false, openWorld: false },
  ui: { label: "Run Study", icon: "experiment" },
  enabled: needsProject,
  input: {
    definition: StudyDefinition,
    wait: z
      .boolean()
      .default(false)
      .describe(
        "Return after the study finishes. Over MCP the call reports progress and stops the study if cancelled.",
      ),
  },
  job: { cancel: "job.cancel" },
  output: z
    .object({
      jobId: z.string(),
      experimentId: ExperimentId,
      status: JobStatus.shape.status,
      /** Replications planned before adaptive stages (selection, precision) add more. */
      total: z.number().int(),
      revision: z.number().int(),
      workers: z.number().int().positive(),
      /** The study's finding, when the call waited for it. */
      statement: z.string().nullable(),
    })
    .strict(),
  examples: [
    {
      title: "Cheapest staffing that keeps throughput at 40 per hour",
      input: {
        wait: true,
        definition: {
          name: "Staffing",
          ...STUDY_RUN,
          replications: 5,
          factors: [OPERATORS, ASSEMBLY_STATIONS],
          method: {
            kind: "optimize",
            objective: {
              metric: {
                scope: "object",
                objectId: "pool_operators",
                metric: "utilizationCalendar",
              },
              direction: "maximize",
            },
            constraints: [{ metric: THROUGHPUT, op: ">=", threshold: 40 }],
            maxPoints: 60,
            selection: { indifferenceZone: 0.02 },
          },
        },
      },
    },
    {
      title: "Which parameters drive throughput (Morris screening)",
      input: {
        definition: {
          name: "Screening",
          ...STUDY_RUN,
          replications: 3,
          factors: [OPERATORS, ASSEMBLY_STATIONS],
          method: { kind: "morris", trajectories: 10 },
          metrics: [THROUGHPUT],
        },
      },
    },
    {
      title: "Calibrate the operator count to last month's 42 parts per hour",
      input: {
        definition: {
          name: "Calibration",
          ...STUDY_RUN,
          replications: 3,
          factors: [OPERATORS],
          method: { kind: "calibrate", targets: [{ metric: THROUGHPUT, observed: 42 }] },
        },
      },
    },
    {
      title: "Replications until throughput is known within 2%",
      input: {
        definition: {
          name: "Precision",
          ...STUDY_RUN,
          method: { kind: "precision", target: { kind: "relative", value: 0.02 } },
          metrics: [THROUGHPUT],
        },
      },
    },
  ],
  handler: async (input, { session }) => {
    const job = startStudyJob(session, input.definition);
    if (input.wait) await job.done;
    return {
      jobId: job.status.jobId,
      experimentId: experimentIdOf(job),
      status: job.status.status,
      total: job.status.progress.total,
      revision: job.revision,
      workers: session.experimentExecutor.concurrency,
      statement: job.experiment?.study?.statement ?? null,
    };
  },
});

export const experimentStatus = defineCommand({
  name: "experiment.status",
  title: "Experiment status",
  use: "Use after experiment.run without wait to poll progress and read the result once finished.",
  description:
    'Progress of an experiment job and, once finished, its result: responseFormat "concise" gives the verdict, ranking and per-arm means with paired differences; "detailed" the full statistical result (grows with replications).',
  scope: "read",
  // Agents use job.status / job.cancel, which cover every kind of job.
  actors: ["gui", "cli"],
  ui: { label: "Experiment Status", icon: "activity" },
  input: { jobId: JobId, responseFormat: ResponseFormat },
  agentDefaults: { responseFormat: "concise" },
  output: z
    .object({
      job: JobStatus,
      experimentId: ExperimentId,
      result: z.union([ExperimentResult, ConciseExperiment]).nullable(),
    })
    .strict(),
  examples: [{ title: "Check", input: { jobId: "job_2", responseFormat: "concise" } }],
  handler: (input, { session }) => {
    const job = session.jobs.get(input.jobId);
    const experimentId = experimentIdOf(job);
    const result =
      job.experiment !== null && input.responseFormat === "concise"
        ? conciseExperiment(experimentId, job.experiment)
        : job.experiment;
    return { job: job.status, experimentId, result };
  },
});

export const experimentCancel = defineCommand({
  name: "experiment.cancel",
  title: "Cancel experiment",
  use: "Use to stop an experiment that is taking too long or was started by mistake.",
  description: "Stops an experiment; finished replications are kept in a cancelled result.",
  scope: "run",
  effects: { destructive: true, idempotent: true, openWorld: false },
  // Agents use job.status / job.cancel, which cover every kind of job.
  actors: ["gui", "cli"],
  ui: { label: "Cancel Experiment", icon: "stop" },
  input: { jobId: JobId },
  output: JobStatus,
  examples: [{ title: "Cancel", input: { jobId: "job_2" } }],
  handler: async (input, { session }) => {
    const status = session.jobs.cancel(input.jobId);
    if (!isTerminal(status.status)) await session.jobs.get(input.jobId).done;
    return session.jobs.get(input.jobId).status;
  },
});
