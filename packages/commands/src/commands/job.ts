import { ExperimentResult } from "@torvel/contracts";
import { ExperimentId } from "@torvel/persistence";
import { z } from "zod";
import { defineCommand } from "../command.ts";
import { ConciseExperiment, conciseExperiment } from "../concise.ts";
import { isTerminal, JobStatus } from "../jobs.ts";
import { ResponseFormat } from "./shared.ts";

/**
 * One status and one cancel command for every kind of job (batch runs,
 * playbacks and experiments), so agents learn one pair instead of two.
 */

const JobId = z.string().min(1).describe("Job id returned by simulation.start or experiment.run.");

export const jobStatus = defineCommand({
  name: "job.status",
  title: "Job status",
  use: "Use after simulation.start or experiment.run without wait (or after a still_running error) to follow the job and get its results.",
  description:
    'Status, progress, run ids and expectation checks of any job. For an experiment it adds the experimentId and, once finished, the result: responseFormat "concise" gives the verdict, ranking and per-arm means with paired differences; "detailed" the full statistical result. Poll until status is completed, cancelled or failed; a playback is running, or ended at its horizon (a seek back runs it again; still open until cancelled).',
  scope: "read",
  ui: { label: "Job Status", icon: "activity" },
  input: { jobId: JobId, responseFormat: ResponseFormat },
  agentDefaults: { responseFormat: "concise" },
  output: z
    .object({
      job: JobStatus,
      /** Set for experiment jobs. */
      experimentId: ExperimentId.nullable(),
      /** The experiment's result once finished; null for other jobs. */
      result: z.union([ExperimentResult, ConciseExperiment]).nullable(),
    })
    .strict(),
  examples: [
    { title: "Follow a run", input: { jobId: "job_1" } },
    { title: "Experiment result in full", input: { jobId: "job_2", responseFormat: "detailed" } },
  ],
  handler: (input, { session }) => {
    const job = session.jobs.get(input.jobId);
    const result =
      job.experiment !== null && job.experimentId !== null && input.responseFormat === "concise"
        ? conciseExperiment(job.experimentId, job.experiment)
        : job.experiment;
    return { job: job.status, experimentId: job.experimentId, result };
  },
});

export const jobCancel = defineCommand({
  name: "job.cancel",
  title: "Cancel job",
  use: "Use to stop a running simulation or experiment, or close an interactive playback.",
  description:
    "Cancels a job of any kind and returns once it has stopped. Completed replications are kept: a batch run is stored as a cancelled run, an experiment as a cancelled result.",
  scope: "run",
  effects: { destructive: true, idempotent: true, openWorld: false },
  ui: { label: "Cancel Job", icon: "stop" },
  input: { jobId: JobId },
  output: JobStatus,
  examples: [{ title: "Cancel", input: { jobId: "job_1" } }],
  handler: async (input, { session }) => {
    const status = session.jobs.cancel(input.jobId);
    if (!isTerminal(status.status)) await session.jobs.get(input.jobId).done;
    return session.jobs.get(input.jobId).status;
  },
});
