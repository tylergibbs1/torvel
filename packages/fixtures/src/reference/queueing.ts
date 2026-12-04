import { chain, constant, exponential, finite, PART, project, seconds, unbounded } from "../dsl.ts";
import { AGREED_TOLERANCE } from "../oracle/equivalence.ts";
import { type LineStation, mmck, saturatedLine } from "../oracle/models.ts";
import type { ReferenceFixture } from "../types.ts";
import { closedForm, ctmc } from "./checks.ts";

/** 30 replications of [2 000 s, 20 000 s), as for M/M/1. */
const LONG_RUN = {
  horizon: seconds(20_000),
  warmup: seconds(2_000),
  replications: 30,
  seedPolicy: { kind: "sequential", baseSeed: 20_261_203 },
} as const;

const { rate, level, share } = AGREED_TOLERANCE;
const factorial = (n: number): number => (n <= 1 ? 1 : n * factorial(n - 1));

// ---------------------------------------------------------------- F1: M/M/c through a pool

const MMC = { lambda: 2.4, mu: 1, c: 3 } as const;

/** Erlang C for M/M/c: probability of waiting, Lq, W and L. */
function erlangC({ lambda, mu, c }: typeof MMC) {
  const a = lambda / mu;
  const rho = a / c;
  let sum = 0;
  for (let k = 0; k < c; k++) sum += a ** k / factorial(k);
  const tail = a ** c / (factorial(c) * (1 - rho));
  const pWait = tail / (sum + tail);
  const lq = (pWait * rho) / (1 - rho);
  const w = lq / lambda + 1 / mu;
  return { rho, pWait, lq, w, l: lambda * w };
}
const F1 = erlangC(MMC);

function mmcThroughPool(id: string, slots: number): ReferenceFixture {
  return {
    id,
    title: `M/M/3 through a 3-unit pool (${slots} slots) against Erlang C`,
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
            interarrival: exponential(1 / MMC.lambda),
          },
          { kind: "queue", id: "queue", name: "Queue", capacity: unbounded },
          { kind: "resourcePool", id: "op", name: "Operators", capacity: MMC.c },
          {
            kind: "processor",
            id: "service",
            name: "Service",
            capacity: slots,
            processTime: exponential(1 / MMC.mu),
            resources: [{ pool: "op", quantity: 1 }],
          },
          { kind: "sink", id: "exit", name: "Exit" },
        ],
        connections: chain("src", "queue", "service", "exit"),
      },
      // Lq is the noisiest metric here: 30 replications left its interval at
      // 0.65δ; 60 bring it under δ/2.
      { ...LONG_RUN, replications: 60 },
    ),
    expected: {
      checks: [
        closedForm({ kind: "utilization", objectId: "op" }, F1.rho, rate),
        closedForm({ kind: "meanOccupancy", objectId: "queue" }, F1.lq, level),
        closedForm({ kind: "wip" }, F1.l, level),
        closedForm({ kind: "cycleTimeSeconds", entityTypeId: "part" }, F1.w, level),
      ],
    },
  };
}

/**
 * F1. Poisson arrivals λ = 2.4/s, one unbounded queue, a station whose slots
 * each need one of 3 operators, exponential service μ = 1/s: M/M/3 with
 * a = λ/μ = 2.4, ρ = a/3 = 0.8. Erlang C: P(wait) = 0.6472, Lq = 2.5888,
 * W = Lq/λ + 1/μ = 2.0787 s, L = λW = 4.9888, pool utilization ρ = 0.8.
 */
export const mmcPool = mmcThroughPool("mmc-pool", 3);

/** F1 variant: 5 slots, same 3-unit pool. The pool binds, so every value is unchanged. */
export const mmcPoolExtraSlots = mmcThroughPool("mmc-pool-extra-slots", 5);

// ---------------------------------------------------------------- F2: blocked source

const F2_LAMBDA = 1;
const F2_MU = 1.25;
const F2_RHO = F2_LAMBDA / F2_MU;

/**
 * M/M/1/K with K = 4: the station (1), the queue (2) and the entity a pausing
 * source holds (1). Arrivals are memoryless and stop while the source holds an
 * entity, so the population is the M/M/1/4 birth–death chain.
 */
const F2_PAUSED = mmck({ arrivalRate: F2_LAMBDA, serviceRate: F2_MU, servers: 1, capacity: 4 });

function blockedSource(id: string, whenBlocked: "pauseArrivals" | "queueAtSource") {
  return project(
    id,
    {
      entityTypes: PART,
      objects: [
        {
          kind: "source",
          id: "src",
          name: "Arrivals",
          entityType: "part",
          interarrival: exponential(1 / F2_LAMBDA),
          whenBlocked,
        },
        { kind: "queue", id: "queue", name: "Queue", capacity: finite(2) },
        {
          kind: "processor",
          id: "service",
          name: "Service",
          processTime: exponential(1 / F2_MU),
        },
        { kind: "sink", id: "exit", name: "Exit" },
      ],
      connections: chain("src", "queue", "service", "exit"),
    },
    LONG_RUN,
  );
}

/**
 * F2. Source λ = 1/s that pauses while blocked → queue of 2 → service
 * μ = 1.25/s. M/M/1/4: throughput = μ(1 − P₀) = 0.8782/s = 3161.4/h,
 * L = 1.5631 (counting the held entity), W = L/throughput = 1.7799 s from
 * creation, utilization 1 − P₀ = 0.7025. Arrivals fall below λ.
 */
export const blockedSourcePauses: ReferenceFixture = {
  id: "blocked-source-pauses",
  title: "Pausing source on M/M/1/4 against closed form",
  kind: "analytic",
  project: blockedSource("blocked source pauses", "pauseArrivals"),
  expected: {
    checks: [
      ctmc({ kind: "utilization", objectId: "service" }, F2_PAUSED.utilization, rate),
      ctmc({ kind: "throughputPerHour" }, F2_PAUSED.throughput * 3600, rate),
      ctmc({ kind: "wip" }, F2_PAUSED.wip, level),
      ctmc({ kind: "cycleTimeSeconds", entityTypeId: "part" }, F2_PAUSED.timeInSystem, level),
    ],
  },
};

/**
 * F2, default source. Arrivals keep their rate and line up in the source, so
 * the queue's limit only moves where entities wait: M/M/1 with ρ = 0.8,
 * throughput λ = 3600/h, L = ρ/(1−ρ) = 4, W = 1/(μ−λ) = 4 s.
 */
export const blockedSourceQueues: ReferenceFixture = {
  id: "blocked-source-queues",
  title: "Queueing source keeps the arrival rate (M/M/1)",
  kind: "analytic",
  project: blockedSource("blocked source queues", "queueAtSource"),
  expected: {
    checks: [
      closedForm({ kind: "utilization", objectId: "service" }, F2_RHO, rate),
      closedForm({ kind: "throughputPerHour" }, F2_LAMBDA * 3600, rate),
      closedForm({ kind: "wip" }, F2_RHO / (1 - F2_RHO), level),
      closedForm(
        { kind: "cycleTimeSeconds", entityTypeId: "part" },
        1 / (F2_MU - F2_LAMBDA),
        level,
      ),
    ],
  },
};

// ---------------------------------------------------------------- F3: tandem without a buffer

const F3_MU = 1;
const F3 = saturatedLine({ rates: [F3_MU, F3_MU], buffers: [0] });
const [F3_A, F3_B] = F3.stations as [LineStation, LineStation];

/**
 * F3. A and B in series, exponential μ = 1/s each, no buffer between them,
 * A never starved (a one-place queue in front of A that a pausing source
 * refills every 1 ms). Blocking after service gives three states — A
 * working/B idle, both working, A blocked/B working — and every transition
 * runs at rate μ, so each has probability 1/3. Throughput = μ·P(B working) =
 * 2μ/3 = 2400/h; A is blocked 1/3 of the time, B starved 1/3.
 */
export const tandemNoBuffer: ReferenceFixture = {
  id: "tandem-no-buffer",
  title: "Two stations without a buffer against the Markov chain",
  kind: "analytic",
  project: project(
    "tandem",
    {
      entityTypes: PART,
      objects: [
        {
          kind: "source",
          id: "src",
          name: "Arrivals",
          entityType: "part",
          interarrival: constant(1, "ms"),
          whenBlocked: "pauseArrivals",
        },
        { kind: "queue", id: "feed", name: "Feed", capacity: finite(1) },
        { kind: "processor", id: "a", name: "A", processTime: exponential(1 / F3_MU) },
        { kind: "processor", id: "b", name: "B", processTime: exponential(1 / F3_MU) },
        { kind: "sink", id: "exit", name: "Exit" },
      ],
      connections: chain("src", "feed", "a", "b", "exit"),
    },
    LONG_RUN,
  ),
  expected: {
    checks: [
      ctmc({ kind: "throughputPerHour" }, F3.throughput * 3600, rate),
      ctmc({ kind: "stateShare", objectId: "a", state: "busy" }, F3_A.busy, share),
      ctmc({ kind: "stateShare", objectId: "a", state: "blocked" }, F3_A.blocked, share),
      ctmc({ kind: "stateShare", objectId: "b", state: "starved" }, F3_B.starved, share),
    ],
  },
};
