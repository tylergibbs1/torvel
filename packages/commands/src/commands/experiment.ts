import { ExperimentDefinition, ExperimentResult, metricKey, TorvelError } from "@torvel/contracts";
import { ExperimentId } from "@torvel/persistence";
import { z } from "zod";
import { Alert, ArmExpectation, ExpectationReport } from "../checks.ts";
import { defineCommand, needsProject } from "../command.ts";
import { ConciseExperiment, conciseExperiment } from "../concise.ts";
import { checkExpectationRefs, expectedMetrics } from "../expect.ts";
import { isTerminal, type Job, JobStatus } from "../jobs.ts";
import { startExperimentJob } from "../runner.ts";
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
    "Runs a baseline against candidate scenarios (and optional grid search) with common random numbers, then reports 95% intervals, paired differences, constraint feasibility and a ranking whose verdict names a best observed arm only when its paired difference against the baseline is significant after Holm's adjustment across all candidates (family-wise error ≤ 5%; never a proven optimum; otherwise a tie or no difference). Returns a job id and the experimentId the result is stored under at once; wait: true returns after it finishes. Results via job.status or results.get with experimentId; saved projects keep them in runs/.",
  scope: "run",
  effects: { destructive: false, idempotent: false, openWorld: false },
  ui: { label: "Run Experiment", icon: "flask-conical", toolbar: { group: "run", order: 5 } },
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
    // Expectations are checked on the arm summaries, so each expected metric must be summarised.
    const listed = new Set(definition.metrics.map(metricKey));
    const metrics = [
      ...definition.metrics,
      ...expectedMetrics(expect).filter((m) => !listed.has(metricKey(m))),
    ];
    const job = startExperimentJob(session, { ...definition, metrics }, expect);
    if (input.wait) await job.done;
    return {
      jobId: job.status.jobId,
      experimentId: experimentIdOf(job),
      status: job.status.status,
      total: job.status.progress.total,
      revision: job.revision,
      workers: session.executor.concurrency,
      ...(expect.length > 0 && input.wait
        ? { expectation: job.status.expectation, alert: job.status.alert }
        : {}),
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
  ui: { label: "Cancel Experiment", icon: "square" },
  input: { jobId: JobId },
  output: JobStatus,
  examples: [{ title: "Cancel", input: { jobId: "job_2" } }],
  handler: async (input, { session }) => {
    const status = session.jobs.cancel(input.jobId);
    if (!isTerminal(status.status)) await session.jobs.get(input.jobId).done;
    return session.jobs.get(input.jobId).status;
  },
});
