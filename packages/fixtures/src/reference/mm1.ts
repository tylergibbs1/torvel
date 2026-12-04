import { chain, exponential, PART, project, seconds, unbounded } from "../dsl.ts";
import { AGREED_TOLERANCE } from "../oracle/equivalence.ts";
import type { ReferenceFixture } from "../types.ts";
import { closedForm } from "./checks.ts";

const LAMBDA = 0.7;
const MU = 1;
const RHO = LAMBDA / MU;

/**
 * M/M/1 with lambda = 0.7/s, mu = 1/s: utilization rho = 0.7, mean number in
 * system rho/(1-rho) = 7/3, mean time in system 1/(mu-lambda) = 10/3 s.
 * 30 replications of [2 000 s, 20 000 s).
 */
export const mm1: ReferenceFixture = {
  id: "mm1",
  title: "M/M/1 queue against closed form",
  kind: "analytic",
  project: project(
    "mm1",
    {
      entityTypes: PART,
      objects: [
        {
          kind: "source",
          id: "src",
          name: "Arrivals",
          entityType: "part",
          interarrival: exponential(1 / LAMBDA),
        },
        { kind: "queue", id: "queue", name: "Queue", capacity: unbounded },
        { kind: "processor", id: "server", name: "Server", processTime: exponential(1 / MU) },
        { kind: "sink", id: "exit", name: "Exit" },
      ],
      connections: chain("src", "queue", "server", "exit"),
    },
    {
      horizon: seconds(20_000),
      warmup: seconds(2_000),
      replications: 30,
      seedPolicy: { kind: "sequential", baseSeed: 20_261_202 },
    },
  ),
  expected: {
    checks: [
      closedForm({ kind: "utilization", objectId: "server" }, RHO, AGREED_TOLERANCE.rate),
      closedForm({ kind: "wip" }, RHO / (1 - RHO), AGREED_TOLERANCE.level),
      closedForm(
        { kind: "cycleTimeSeconds", entityTypeId: "part" },
        1 / (MU - LAMBDA),
        AGREED_TOLERANCE.level,
      ),
    ],
  },
};
