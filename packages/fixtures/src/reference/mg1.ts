import type { Distribution } from "@torvel/contracts";
import {
  chain,
  erlang,
  exponential,
  lognormal,
  PART,
  project,
  seconds,
  unbounded,
} from "../dsl.ts";
import { AGREED_TOLERANCE } from "../oracle/equivalence.ts";
import type { ReferenceFixture } from "../types.ts";
import { closedForm } from "./checks.ts";

const LAMBDA = 0.7;
const MEAN_SERVICE = 1;

/**
 * M/G/1 by Pollaczek–Khinchine: with arrival rate lambda, service mean E[S] and
 * second moment E[S²], rho = lambda·E[S], Wq = lambda·E[S²] / (2(1 − rho)),
 * W = Wq + E[S] and, by Little's law, L = lambda·W.
 * 30 replications of [2 000 s, horizon).
 */
function pollaczekKhinchine(
  id: string,
  title: string,
  service: Distribution,
  secondMoment: number,
  baseSeed: number,
  horizonSeconds: number,
): ReferenceFixture {
  const rho = LAMBDA * MEAN_SERVICE;
  const w = (LAMBDA * secondMoment) / (2 * (1 - rho)) + MEAN_SERVICE;
  return {
    id,
    title,
    kind: "analytic",
    project: project(
      id,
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
          { kind: "processor", id: "server", name: "Server", processTime: service },
          { kind: "sink", id: "exit", name: "Exit" },
        ],
        connections: chain("src", "queue", "server", "exit"),
      },
      {
        horizon: seconds(horizonSeconds),
        warmup: seconds(2_000),
        replications: 30,
        seedPolicy: { kind: "sequential", baseSeed },
      },
    ),
    expected: {
      checks: [
        closedForm({ kind: "utilization", objectId: "server" }, rho, AGREED_TOLERANCE.rate),
        closedForm({ kind: "wip" }, LAMBDA * w, AGREED_TOLERANCE.level),
        closedForm({ kind: "cycleTimeSeconds", entityTypeId: "part" }, w, AGREED_TOLERANCE.level),
      ],
    },
  };
}

const LOGNORMAL_SD = 1.5;
const ERLANG_K = 3;

/**
 * M/G/1, lognormal service (mean 1 s, sd 1.5 s): E[S²] = sd² + mean² = 3.25 s².
 * The heavy service tail needs longer runs (60 000 s) for a 5% interval.
 */
export const mg1Lognormal = pollaczekKhinchine(
  "mg1-lognormal",
  "M/G/1 with lognormal service against Pollaczek–Khinchine",
  lognormal(MEAN_SERVICE, LOGNORMAL_SD),
  LOGNORMAL_SD * LOGNORMAL_SD + MEAN_SERVICE * MEAN_SERVICE,
  20_261_203,
  60_000,
);

/** M/E₃/1, Erlang-3 service (mean 1 s): E[S²] = mean²(1 + 1/k) = 4/3 s². */
export const mek1Erlang = pollaczekKhinchine(
  "mek1-erlang",
  "M/E_k/1 with Erlang-3 service against Pollaczek–Khinchine",
  erlang(ERLANG_K, MEAN_SERVICE),
  MEAN_SERVICE * MEAN_SERVICE * (1 + 1 / ERLANG_K),
  20_261_204,
  20_000,
);
