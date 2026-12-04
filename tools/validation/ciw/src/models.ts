import { defineModel, EXIT, type ValidModel } from "./spec.ts";

const exp = (mean: number) => ({ kind: "exponential", mean }) as const;
const toExit = [{ to: EXIT, p: 1 }] as const;

/** The tier-2 models compared against Ciw. Times are in minutes. */
export const MODELS: readonly ValidModel[] = [
  defineModel({
    id: "mm1",
    title: "M/M/1",
    purpose: "Single FIFO server, Poisson arrivals, exponential service (rho = 0.75).",
    horizon: 5000,
    warmup: 500,
    replications: 300,
    stations: [
      { id: "s", name: "Server", servers: 1, queueCapacity: "unbounded", service: exp(0.75) },
    ],
    classes: [{ id: "job", name: "Job", interarrival: exp(1), entry: "s", routes: { s: toExit } }],
  }),
  defineModel({
    id: "mmc",
    title: "M/M/3",
    purpose: "Three parallel servers sharing one FIFO queue (rho = 0.8).",
    horizon: 3000,
    warmup: 500,
    replications: 3000,
    stations: [
      { id: "s", name: "Servers", servers: 3, queueCapacity: "unbounded", service: exp(1.2) },
    ],
    classes: [
      { id: "job", name: "Job", interarrival: exp(0.5), entry: "s", routes: { s: toExit } },
    ],
  }),
  defineModel({
    id: "tandemblock",
    title: "Tandem line with finite buffers (exponential)",
    purpose:
      "Three stations in series with 1 and 0 waiting places before stations 2 and 3: blocking after service.",
    horizon: 6000,
    warmup: 1000,
    replications: 3000,
    stations: [
      { id: "a", name: "Station A", servers: 1, queueCapacity: "unbounded", service: exp(1) },
      { id: "b", name: "Station B", servers: 1, queueCapacity: 1, service: exp(1) },
      { id: "c", name: "Station C", servers: 1, queueCapacity: 0, service: exp(1) },
    ],
    classes: [
      {
        id: "job",
        name: "Job",
        interarrival: exp(2),
        entry: "a",
        routes: { a: [{ to: "b", p: 1 }], b: [{ to: "c", p: 1 }], c: toExit },
      },
    ],
  }),
  defineModel({
    id: "jackson",
    title: "Open network with probabilistic routing and feedback",
    purpose: "Router branches and a feedback loop (Select Output vs routing matrix).",
    horizon: 4000,
    warmup: 500,
    replications: 300,
    stations: [
      { id: "a", name: "Station A", servers: 1, queueCapacity: "unbounded", service: exp(0.6) },
      { id: "b", name: "Station B", servers: 2, queueCapacity: "unbounded", service: exp(1.5) },
      { id: "c", name: "Station C", servers: 1, queueCapacity: "unbounded", service: exp(0.8) },
    ],
    classes: [
      {
        id: "job",
        name: "Job",
        interarrival: exp(1),
        entry: "a",
        routes: {
          a: [
            { to: "b", p: 0.6 },
            { to: "c", p: 0.4 },
          ],
          b: [
            { to: "a", p: 0.25 },
            { to: EXIT, p: 0.75 },
          ],
          c: toExit,
        },
      },
    ],
  }),
  defineModel({
    id: "nonmarkov",
    title: "Non-Markovian line with blocking",
    purpose:
      "Triangular arrivals; uniform, triangular, deterministic and empirical service; buffers of 1, 0 and 2. No closed form.",
    horizon: 5000,
    warmup: 500,
    replications: 300,
    stations: [
      {
        id: "s1",
        name: "Station 1",
        servers: 1,
        queueCapacity: "unbounded",
        service: { kind: "uniform", min: 0.5, max: 1.1 },
      },
      {
        id: "s2",
        name: "Station 2",
        servers: 1,
        queueCapacity: 1,
        service: { kind: "triangular", min: 0.4, mode: 0.7, max: 1.1 },
      },
      {
        id: "s3",
        name: "Station 3",
        servers: 1,
        queueCapacity: 0,
        service: { kind: "constant", value: 0.75 },
      },
      {
        id: "s4",
        name: "Station 4",
        servers: 1,
        queueCapacity: 2,
        service: { kind: "empirical", values: [0.5, 0.8, 1.1], probs: [0.3, 0.5, 0.2] },
      },
    ],
    classes: [
      {
        id: "job",
        name: "Job",
        interarrival: { kind: "triangular", min: 0.5, mode: 1, max: 1.5 },
        entry: "s1",
        routes: {
          s1: [{ to: "s2", p: 1 }],
          s2: [{ to: "s3", p: 1 }],
          s3: [{ to: "s4", p: 1 }],
          s4: toExit,
        },
      },
    ],
  }),
  defineModel({
    id: "twoclass",
    title: "Two customer classes with class-specific routing",
    purpose:
      "Two arrival streams share a FIFO station, then route by class (byAttribute router vs per-class routing matrices); class b feeds back.",
    horizon: 5000,
    warmup: 500,
    replications: 300,
    stations: [
      {
        id: "m",
        name: "Shared station",
        servers: 2,
        queueCapacity: "unbounded",
        service: { kind: "uniform", min: 0.8, max: 1.8 },
      },
      {
        id: "x",
        name: "Class A station",
        servers: 1,
        queueCapacity: "unbounded",
        service: { kind: "triangular", min: 0.5, mode: 1, max: 1.5 },
      },
      {
        id: "y",
        name: "Class B station",
        servers: 1,
        queueCapacity: "unbounded",
        service: exp(1.2),
      },
    ],
    classes: [
      {
        id: "a",
        name: "Class A",
        interarrival: exp(1.6),
        entry: "m",
        routes: { m: [{ to: "x", p: 1 }], x: toExit },
      },
      {
        id: "b",
        name: "Class B",
        interarrival: exp(2.5),
        entry: "m",
        routes: {
          m: [{ to: "y", p: 1 }],
          y: [
            { to: "m", p: 0.3 },
            { to: EXIT, p: 0.7 },
          ],
        },
      },
    ],
  }),
  defineModel({
    id: "shifts",
    title: "Server schedule (non-preemptive shifts)",
    purpose:
      "Two servers work 480 of every 600 minutes; the backlog built off shift flows into a deterministic second station.",
    horizon: 6000,
    warmup: 1200,
    replications: 300,
    stations: [
      {
        id: "s",
        name: "Shift station",
        servers: 2,
        queueCapacity: "unbounded",
        service: exp(1),
        shift: { cycle: 600, onUntil: 480 },
      },
      {
        id: "t",
        name: "Downstream",
        servers: 1,
        queueCapacity: "unbounded",
        service: { kind: "constant", value: 0.6 },
      },
    ],
    classes: [
      {
        id: "job",
        name: "Job",
        interarrival: exp(1 / 1.2),
        entry: "s",
        routes: { s: [{ to: "t", p: 1 }], t: toExit },
      },
    ],
  }),
  defineModel({
    id: "lognormal",
    title: "Two-station line with lognormal and Erlang service",
    purpose:
      "Lognormal service (mean 0.8, sd 1.0, a heavy right tail) feeding an Erlang-4 station (mean 0.7); unbounded queues.",
    horizon: 5000,
    warmup: 500,
    replications: 300,
    stations: [
      {
        id: "a",
        name: "Lognormal station",
        servers: 1,
        queueCapacity: "unbounded",
        service: { kind: "lognormal", mean: 0.8, sd: 1 },
      },
      {
        id: "b",
        name: "Erlang station",
        servers: 1,
        queueCapacity: "unbounded",
        service: { kind: "erlang", k: 4, mean: 0.7 },
      },
    ],
    classes: [
      {
        id: "job",
        name: "Job",
        interarrival: exp(1),
        entry: "a",
        routes: { a: [{ to: "b", p: 1 }], b: toExit },
      },
    ],
  }),
  defineModel({
    id: "blockorder",
    title: "Two stations blocking on one finite buffer",
    purpose:
      "A fast and a slow station feed a one-place buffer before a busy station (rho = 0.84): several feeders block at once and enter in order of block time.",
    horizon: 5000,
    warmup: 500,
    replications: 4000,
    stations: [
      { id: "a", name: "Fast feeder", servers: 1, queueCapacity: "unbounded", service: exp(0.5) },
      { id: "b", name: "Slow feeder", servers: 1, queueCapacity: "unbounded", service: exp(1.5) },
      { id: "c", name: "Shared station", servers: 1, queueCapacity: 1, service: exp(1.4) },
    ],
    classes: [
      {
        id: "x",
        name: "Via fast feeder",
        interarrival: exp(1 / 0.3),
        entry: "a",
        routes: { a: [{ to: "c", p: 1 }], c: toExit },
      },
      {
        id: "y",
        name: "Via slow feeder",
        interarrival: exp(1 / 0.3),
        entry: "b",
        routes: { b: [{ to: "c", p: 1 }], c: toExit },
      },
    ],
  }),
  defineModel({
    id: "drop",
    title: "Finite entry queue that drops arrivals",
    purpose:
      "Two servers with two waiting places (M/M/2/4, offered load 1.67): arrivals finding it full are dropped (Ciw rejection), then a downstream station.",
    horizon: 5000,
    warmup: 500,
    replications: 300,
    stations: [
      { id: "a", name: "Loss station", servers: 2, queueCapacity: 2, service: exp(1) },
      { id: "b", name: "Downstream", servers: 1, queueCapacity: "unbounded", service: exp(0.5) },
    ],
    classes: [
      {
        id: "job",
        name: "Job",
        interarrival: exp(0.6),
        entry: "a",
        routes: { a: [{ to: "b", p: 1 }], b: toExit },
      },
    ],
  }),
  defineModel({
    id: "priority",
    title: "Two priority classes (non-preemptive)",
    purpose:
      "A high and a low priority class share a single server (rho = 0.7), then a two-server station; priority queues rank by class, FIFO within a class.",
    horizon: 5000,
    warmup: 500,
    replications: 300,
    stations: [
      { id: "a", name: "Priority server", servers: 1, queueCapacity: "unbounded", service: exp(1) },
      {
        id: "b",
        name: "Second station",
        servers: 2,
        queueCapacity: "unbounded",
        service: exp(1.2),
      },
    ],
    classes: [
      {
        id: "hi",
        name: "High",
        interarrival: exp(1 / 0.3),
        entry: "a",
        routes: { a: [{ to: "b", p: 1 }], b: toExit },
        priority: 0,
      },
      {
        id: "lo",
        name: "Low",
        interarrival: exp(1 / 0.4),
        entry: "a",
        routes: { a: [{ to: "b", p: 1 }], b: toExit },
        priority: 1,
      },
    ],
  }),
  defineModel({
    id: "erlangb",
    title: "Pure loss station (Erlang B)",
    purpose:
      "Three servers and no waiting places (M/M/3/3, offered load 2): an arrival finding every server busy is dropped (Ciw rejection; Torvel zero-place dropping queue).",
    horizon: 5000,
    warmup: 500,
    replications: 300,
    stations: [{ id: "s", name: "Loss servers", servers: 3, queueCapacity: 0, service: exp(1) }],
    classes: [
      { id: "job", name: "Job", interarrival: exp(0.5), entry: "s", routes: { s: toExit } },
    ],
  }),
];
