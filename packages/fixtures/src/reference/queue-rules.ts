import { chain, constant, exponential, finite, PART, project, seconds, unbounded } from "../dsl.ts";
import { AGREED_TOLERANCE } from "../oracle/equivalence.ts";
import type { AnalyticExpectation, ReferenceFixture } from "../types.ts";
import { closedForm } from "./checks.ts";

/**
 * A part every second into a one-place queue set to drop, before a 3 s
 * processor, [0, 10). Departures (phase 0) come before arrivals (phase 2) but
 * the queue moves its part on only at dispatch (phase 3), so an arrival at a
 * completion instant finds it full. Parts 2, 3, 5, 6, 8 and 9 are dropped;
 * 0, 1 and 4 complete at 3, 6 and 9; 7 is in service at the end.
 */
export const queueDropsWhenFull: ReferenceFixture = {
  id: "queue-drops-when-full",
  title: "A full queue set to drop removes arrivals",
  kind: "deterministic",
  project: project(
    "drop when full",
    {
      entityTypes: PART,
      objects: [
        {
          kind: "source",
          id: "src",
          name: "Arrivals",
          entityType: "part",
          interarrival: constant(1),
        },
        { kind: "queue", id: "q", name: "Queue", capacity: finite(1), whenFull: "drop" },
        { kind: "processor", id: "p", name: "Processor", processTime: constant(3) },
        { kind: "sink", id: "exit", name: "Exit" },
      ],
      connections: chain("src", "q", "p", "exit"),
    },
    { horizon: seconds(10), trace: { kind: "bounded", maxEntries: 1000 } },
  ),
  expected: {
    arrivals: 10,
    completions: 3,
    dropped: 6,
    inSystemAtEnd: 1,
    objects: { q: { dropped: 6, entered: 4 }, src: { exited: 10 } },
    trace: {
      kinds: ["drop"],
      rows: [
        [2000, "drop", "q", 2],
        [3000, "drop", "q", 3],
        [5000, "drop", "q", 5],
        [6000, "drop", "q", 6],
        [8000, "drop", "q", 8],
        [9000, "drop", "q", 9],
      ],
    },
  },
};

const MM1K = { lambda: 0.9, mu: 1, waiting: 3 } as const;
const K = MM1K.waiting + 1;
const RHO_K = MM1K.lambda / MM1K.mu;
/** Stationary P(n in system), n = 0..K, of M/M/1/K. */
const P = Array.from({ length: K + 1 }, (_, n) => {
  let rn = 1;
  for (let i = 0; i < n; i++) rn *= RHO_K;
  let rk1 = 1;
  for (let i = 0; i <= K; i++) rk1 *= RHO_K;
  return (rn * (1 - RHO_K)) / (1 - rk1);
});
const P_FULL = P[K] as number;

/**
 * M/M/1/K loss system (K = 4: three waiting places, one server), lambda = 0.9/s,
 * mu = 1/s. Arrivals finding K in the system are dropped: P_K = rho^K (1-rho) /
 * (1-rho^(K+1)), drop rate lambda P_K, utilization 1 - P_0, L = sum n P_n.
 */
export const mm1kDrop: ReferenceFixture = {
  id: "mm1k-drop",
  title: "M/M/1/K loss queue against closed form",
  kind: "analytic",
  project: project(
    "mm1k drop",
    {
      entityTypes: PART,
      objects: [
        {
          kind: "source",
          id: "src",
          name: "Arrivals",
          entityType: "part",
          interarrival: exponential(1 / MM1K.lambda),
        },
        {
          kind: "queue",
          id: "queue",
          name: "Queue",
          capacity: finite(MM1K.waiting),
          whenFull: "drop",
        },
        { kind: "processor", id: "server", name: "Server", processTime: exponential(1 / MM1K.mu) },
        { kind: "sink", id: "exit", name: "Exit" },
      ],
      connections: chain("src", "queue", "server", "exit"),
    },
    {
      horizon: seconds(20_000),
      warmup: seconds(1_000),
      replications: 30,
      seedPolicy: { kind: "sequential", baseSeed: 20_261_203 },
    },
  ),
  expected: {
    checks: [
      closedForm(
        { kind: "utilization", objectId: "server" },
        1 - (P[0] as number),
        AGREED_TOLERANCE.rate,
      ),
      closedForm({ kind: "droppedPerHour" }, MM1K.lambda * P_FULL * 3600, AGREED_TOLERANCE.level),
      closedForm(
        { kind: "wip" },
        P.reduce((sum, p, n) => sum + n * p, 0),
        AGREED_TOLERANCE.level,
      ),
    ],
  },
};

/** Two part types with a number attribute `priority` (urgent 1, normal 0). */
const RANKED = [
  { id: "normal", name: "Normal", attributes: { priority: { type: "number", default: 0 } } },
  { id: "urgent", name: "Urgent", attributes: { priority: { type: "number", default: 1 } } },
] as const;

/**
 * Normal parts at 0, 1 and 2 s and an urgent one at 2.5 s into a priority
 * queue (highest first) before a 10 s processor. The urgent part overtakes
 * both waiting normal ones; equal ranks stay first come, first served.
 * Ids: n0=0, n1=1, n2=2, u0=3.
 */
export const priorityQueueOrder: ReferenceFixture = {
  id: "priority-queue-order",
  title: "Priority queue: highest first, FIFO within a rank",
  kind: "deterministic",
  project: project(
    "priority queue",
    {
      entityTypes: [...RANKED],
      objects: [
        {
          kind: "source",
          id: "src_n",
          name: "Normal arrivals",
          entityType: "normal",
          interarrival: constant(1),
          maxArrivals: 3,
        },
        {
          kind: "source",
          id: "src_u",
          name: "Urgent arrivals",
          entityType: "urgent",
          interarrival: constant(100),
          startAt: seconds(2.5),
          maxArrivals: 1,
        },
        {
          kind: "queue",
          id: "q",
          name: "Queue",
          capacity: unbounded,
          discipline: { kind: "priority", attribute: "priority" },
        },
        { kind: "processor", id: "p", name: "Processor", processTime: constant(10) },
        { kind: "sink", id: "exit", name: "Exit" },
      ],
      connections: [...chain("src_n", "q", "p", "exit"), ...chain("src_u", "q")],
    },
    { horizon: seconds(35), trace: { kind: "bounded", maxEntries: 1000 } },
  ),
  expected: {
    trace: {
      kinds: ["start"],
      rows: [
        [0, "start", "p", 0],
        [10000, "start", "p", 3],
        [20000, "start", "p", 1],
        [30000, "start", "p", 2],
      ],
    },
  },
};

/**
 * One operator shared by stations A (2 slots, normal parts at 0 and 1 s) and
 * B (urgent part at 2 s), both ranking requests by `priority`; 10 s each,
 * released on exit. A's second part asks first (1 s) but B's urgent request
 * ranks higher and gets the operator when A's first part leaves at 10 s.
 * Ids: n0=0, n1=1, u0=2.
 */
export const resourcePriorityOrder: ReferenceFixture = {
  id: "resource-priority-order",
  title: "Resource requests by priority, then first come",
  kind: "deterministic",
  project: project(
    "resource priority",
    {
      entityTypes: [...RANKED],
      objects: [
        {
          kind: "source",
          id: "src_n",
          name: "Normal arrivals",
          entityType: "normal",
          interarrival: constant(1),
          maxArrivals: 2,
        },
        {
          kind: "source",
          id: "src_u",
          name: "Urgent arrivals",
          entityType: "urgent",
          interarrival: constant(100),
          startAt: seconds(2),
          maxArrivals: 1,
        },
        { kind: "resourcePool", id: "op", name: "Operator", capacity: 1 },
        {
          kind: "processor",
          id: "a",
          name: "A",
          capacity: 2,
          processTime: constant(10),
          resources: [{ pool: "op", quantity: 1 }],
          resourcePriority: { attribute: "priority" },
        },
        {
          kind: "processor",
          id: "b",
          name: "B",
          processTime: constant(10),
          resources: [{ pool: "op", quantity: 1 }],
          resourcePriority: { attribute: "priority" },
        },
        { kind: "sink", id: "exit", name: "Exit" },
      ],
      connections: [
        ...chain("src_n", "a", "exit"),
        ...chain("src_u", "b"),
        { id: "c_b_exit", from: "b", to: "exit" },
      ],
    },
    { horizon: seconds(35), trace: { kind: "bounded", maxEntries: 1000 } },
  ),
  expected: {
    trace: {
      kinds: ["start"],
      rows: [
        [0, "start", "a", 0],
        [10000, "start", "b", 2],
        [20000, "start", "a", 1],
      ],
    },
  },
};

const COBHAM = { high: 0.3, low: 0.4, mu: 1 } as const;
/** Mean residual work W0 = sum lambda_i E[S^2] / 2, exponential service E[S^2] = 2/mu^2. */
const W0 = ((COBHAM.high + COBHAM.low) * (2 / (COBHAM.mu * COBHAM.mu))) / 2;
const SIGMA1 = COBHAM.high / COBHAM.mu;
const SIGMA2 = SIGMA1 + COBHAM.low / COBHAM.mu;
/** Cobham's non-preemptive priority M/M/1 waits: W0/(1-s1) and W0/((1-s1)(1-s2)). */
const T_HIGH = W0 / (1 - SIGMA1) + 1 / COBHAM.mu;
const T_LOW = W0 / ((1 - SIGMA1) * (1 - SIGMA2)) + 1 / COBHAM.mu;

/** Ciw-style classes: lower `priority` is served first (class 0 most urgent). */
const CLASSES = [
  { id: "high", name: "High", attributes: { priority: { type: "number", default: 0 } } },
  { id: "low", name: "Low", attributes: { priority: { type: "number", default: 1 } } },
] as const;

const classSources = [
  {
    kind: "source",
    id: "src_high",
    name: "High arrivals",
    entityType: "high",
    interarrival: exponential(1 / COBHAM.high),
  },
  {
    kind: "source",
    id: "src_low",
    name: "Low arrivals",
    entityType: "low",
    interarrival: exponential(1 / COBHAM.low),
  },
] as const;

const cobhamChecks = (utilized: string): AnalyticExpectation => ({
  checks: [
    closedForm({ kind: "utilization", objectId: utilized }, SIGMA2, AGREED_TOLERANCE.rate),
    closedForm({ kind: "cycleTimeSeconds", entityTypeId: "high" }, T_HIGH, AGREED_TOLERANCE.level),
    closedForm({ kind: "cycleTimeSeconds", entityTypeId: "low" }, T_LOW, AGREED_TOLERANCE.level),
  ],
});

const cobhamRuns = (baseSeed: number) =>
  ({
    horizon: seconds(40_000),
    warmup: seconds(2_000),
    replications: 30,
    seedPolicy: { kind: "sequential", baseSeed },
  }) as const;

/**
 * Two-class non-preemptive priority M/M/1 (lambda 0.3/s high, 0.4/s low,
 * mu = 1/s) through one priority queue ranking `priority` lowest first.
 * Cobham: T_high = 2 s, T_low = 13/3 s, utilization 0.7.
 */
export const priorityQueueCobham: ReferenceFixture = {
  id: "priority-queue-cobham",
  title: "Non-preemptive priority M/M/1 (queue) against Cobham",
  kind: "analytic",
  project: project(
    "priority queue cobham",
    {
      entityTypes: [...CLASSES],
      objects: [
        ...classSources,
        {
          kind: "queue",
          id: "queue",
          name: "Queue",
          capacity: unbounded,
          discipline: { kind: "priority", attribute: "priority", order: "lowestFirst" },
        },
        {
          kind: "processor",
          id: "server",
          name: "Server",
          processTime: exponential(1 / COBHAM.mu),
        },
        { kind: "sink", id: "exit", name: "Exit" },
      ],
      connections: [...chain("src_high", "queue", "server", "exit"), ...chain("src_low", "queue")],
    },
    cobhamRuns(20_261_204),
  ),
  expected: cobhamChecks("server"),
};

/**
 * The same system with the priority on the resource: each class has its own
 * FIFO queue and station, and the stations share one server unit whose
 * requests rank by `priority` lowest first. Same Cobham truths, measured on
 * the pool. Each station has two slots so its next part already holds a
 * request when the unit is released (with one slot it could ask only after
 * the release, which would hand the unit to the other class first); the
 * single unit, not the slots, bounds service.
 */
export const resourcePriorityCobham: ReferenceFixture = {
  id: "resource-priority-cobham",
  title: "Non-preemptive priority M/M/1 (shared resource) against Cobham",
  kind: "analytic",
  project: project(
    "resource priority cobham",
    {
      entityTypes: [...CLASSES],
      objects: [
        ...classSources,
        { kind: "resourcePool", id: "server", name: "Server", capacity: 1 },
        ...(["high", "low"] as const).flatMap((c) => [
          { kind: "queue" as const, id: `q_${c}`, name: `${c} queue`, capacity: unbounded },
          {
            kind: "processor" as const,
            id: `st_${c}`,
            name: `${c} station`,
            capacity: 2,
            processTime: exponential(1 / COBHAM.mu),
            resources: [{ pool: "server", quantity: 1 }],
            resourcePriority: { attribute: "priority", order: "lowestFirst" as const },
          },
        ]),
        { kind: "sink", id: "exit", name: "Exit" },
      ],
      connections: [
        ...chain("src_high", "q_high", "st_high", "exit"),
        ...chain("src_low", "q_low", "st_low"),
        { id: "c_low_exit", from: "st_low", to: "exit" },
      ],
    },
    cobhamRuns(20_261_205),
  ),
  expected: cobhamChecks("server"),
};

const ERLANG_B = { lambda: 2, mu: 1, servers: 3 } as const;
/** Erlang B blocking probability by the stable recursion B(c) = a B(c-1) / (c + a B(c-1)). */
const BLOCKING = (() => {
  const a = ERLANG_B.lambda / ERLANG_B.mu;
  let b = 1;
  for (let c = 1; c <= ERLANG_B.servers; c++) b = (a * b) / (c + a * b);
  return b;
})();

/**
 * M/M/3/3 pure loss (Erlang B), lambda = 2/s, mu = 1/s: a queue with no
 * places set to drop passes an arrival straight to a free server and drops it
 * otherwise. B(3, 2) = 4/19; drop rate lambda B; utilization a(1 - B)/c.
 */
export const erlangBLoss: ReferenceFixture = {
  id: "erlang-b-loss",
  title: "M/M/c/c loss system against Erlang B",
  kind: "analytic",
  project: project(
    "erlang b",
    {
      entityTypes: PART,
      objects: [
        {
          kind: "source",
          id: "src",
          name: "Arrivals",
          entityType: "part",
          interarrival: exponential(1 / ERLANG_B.lambda),
        },
        { kind: "queue", id: "gate", name: "Gate", capacity: finite(0), whenFull: "drop" },
        {
          kind: "processor",
          id: "servers",
          name: "Servers",
          capacity: ERLANG_B.servers,
          processTime: exponential(1 / ERLANG_B.mu),
        },
        { kind: "sink", id: "exit", name: "Exit" },
      ],
      connections: chain("src", "gate", "servers", "exit"),
    },
    {
      horizon: seconds(10_000),
      warmup: seconds(500),
      replications: 30,
      seedPolicy: { kind: "sequential", baseSeed: 20_261_206 },
    },
  ),
  expected: {
    checks: [
      closedForm(
        { kind: "utilization", objectId: "servers" },
        ((ERLANG_B.lambda / ERLANG_B.mu) * (1 - BLOCKING)) / ERLANG_B.servers,
        AGREED_TOLERANCE.rate,
      ),
      closedForm(
        { kind: "droppedPerHour" },
        ERLANG_B.lambda * BLOCKING * 3600,
        AGREED_TOLERANCE.level,
      ),
    ],
  },
};
