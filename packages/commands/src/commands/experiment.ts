import { ExperimentDefinition, ExperimentResult, UnbuiltError } from "@unbuilt/contracts";
import { ExperimentId } from "@unbuilt/persistence";
import { z } from "zod";
import { defineCommand, needsProject } from "../command.ts";
import { isTerminal, type Job, JobStatus } from "../jobs.ts";
import { startExperimentJob } from "../runner.ts";

function experimentIdOf(job: Job): ExperimentId {
  if (job.experimentId === null) {
    throw new UnbuiltError("not_found", `${job.status.jobId} is not an experiment job`);
  }
  return job.experimentId;
}

const JobId = z.string().min(1).describe("Experiment job id from experiment.run.");

export const experimentRun = defineCommand({
  name: "experiment.run",
  title: "Run experiment",
  use: "Use to compare a baseline with one or more alternatives statistically (several replications, confidence intervals, ranking) rather than a single run.",
  description:
    "Runs a baseline against candidate scenarios (and optional grid search) with common random numbers, then reports 95% intervals, paired differences, constraint feasibility and a ranking whose verdict names a best observed arm only when its paired 95% interval against the baseline excludes zero (never a proven optimum; otherwise a tie or no difference). Returns a job id and the experimentId the result is stored under at once; wait: true returns after it finishes. Results via experiment.status or results.get with experimentId; saved projects keep them in runs/.",
  scope: "run",
  ui: { label: "Run Experiment", icon: "flask-conical", toolbar: { group: "run", order: 5 } },
  enabled: needsProject,
  input: { definition: ExperimentDefinition, wait: z.boolean().default(false) },
  output: z
    .object({
      jobId: z.string(),
      experimentId: ExperimentId,
      status: JobStatus.shape.status,
      total: z.number().int(),
      /** Model revision the experiment was planned on (unsaved edits included). */
      revision: z.number().int(),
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
    const job = startExperimentJob(session, input.definition);
    if (input.wait) await job.done;
    return {
      jobId: job.status.jobId,
      experimentId: experimentIdOf(job),
      status: job.status.status,
      total: job.status.progress.total,
      revision: job.revision,
    };
  },
});

export const experimentStatus = defineCommand({
  name: "experiment.status",
  title: "Experiment status",
  use: "Use after experiment.run without wait to poll progress and read the result once finished.",
  description: "Progress of an experiment job and, once finished, its full result.",
  scope: "read",
  ui: { label: "Experiment Status", icon: "activity" },
  input: { jobId: JobId },
  output: z
    .object({ job: JobStatus, experimentId: ExperimentId, result: ExperimentResult.nullable() })
    .strict(),
  examples: [{ title: "Check", input: { jobId: "job_2" } }],
  handler: (input, { session }) => {
    const job = session.jobs.get(input.jobId);
    return { job: job.status, experimentId: experimentIdOf(job), result: job.experiment };
  },
});

export const experimentCancel = defineCommand({
  name: "experiment.cancel",
  title: "Cancel experiment",
  use: "Use to stop an experiment that is taking too long or was started by mistake.",
  description: "Stops an experiment; finished replications are kept in a cancelled result.",
  scope: "run",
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
