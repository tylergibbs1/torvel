/** Every semantic mapping the emitters rely on. The report prints this list verbatim. */
export const SEMANTIC_MAPPINGS: readonly { readonly topic: string; readonly mapping: string }[] = [
  {
    topic: "Station",
    mapping:
      "A Ciw node (FIFO queue + c servers) is an Torvel Queue feeding a Processor with capacity c. A queue capacity of 0 omits the Queue and connects straight to the Processor, except at an entry station, where a Queue with no places and `whenFull: drop` passes arrivals to a free server and drops the rest (Erlang B).",
  },
  {
    topic: "Queue capacity",
    mapping:
      "Ciw `queue_capacities` counts waiting places only (node capacity = queue + servers); Torvel Queue capacity counts the same places, and a finished entity waits in its Processor slot.",
  },
  {
    topic: "Blocking",
    mapping:
      "Ciw Type I blocking (blocked customer keeps its server) = Torvel Processor holding a finished entity until downstream accepts. Blocked time is not busy time in either.",
  },
  {
    topic: "Arrivals at a full entry",
    mapping:
      "Ciw rejects an arrival that finds its first node full (queue full and every server busy). An Torvel entry Queue with `whenFull: drop` removes it and counts it in system.dropped. A finite entry queue may take arrivals only (Ciw would block a transfer from another station there) and has no shift. Dropped = rejections (Ciw) or drops (Torvel) in the window, per hour.",
  },
  {
    topic: "First arrival",
    mapping:
      "Torvel's Source creates its first entity at `startAt` = 0; Ciw samples the first inter-arrival. The generated script wraps each arrival distribution in `FirstAtZero` so both start with an arrival at t = 0.",
  },
  {
    topic: "Finite buffers with several feeders",
    mapping:
      "Both admit blocked customers in order of blocking time: Ciw's node blocked_queue, Torvel's WaitList (first refusal time, then refusal order, ahead of same-instant newcomers). A finite queue may be fed by any number of other stations, not by its own.",
  },
  {
    topic: "Routing",
    mapping:
      "Ciw routing matrix row (rest exits) = Torvel probability Router after the Processor (target chosen at service end; the entity waits for that target). Classes that route differently get a byAttribute Router on the `cls` attribute first.",
  },
  {
    topic: "Customer classes",
    mapping:
      "One Ciw class = one Torvel entity type with a `cls` attribute defaulting to its id, created by its own Source. Service times cannot depend on the class in Torvel, so they do not in the spec. Without priorities both serve FIFO across classes.",
  },
  {
    topic: "Priorities",
    mapping:
      "Ciw `priority_classes` (lower first, non-preemptive, at every node) = a `priority` number attribute on each entity type and Queues with discipline `{kind: priority, attribute: priority, order: lowestFirst}` (stable, so FIFO within a class). Every queue must be unbounded. Models with priorities also compare time in system per class, which priorities change while the overall mean barely moves.",
  },
  {
    topic: "Shifts",
    mapping:
      "Ciw `Schedule([c, 0], [onUntil, cycle], preemption=False)` = Torvel Schedule with one shift [0, onUntil) on the Processor (off shift it starts no new work; work in progress finishes). The queue must be unbounded because Ciw sizes a node with its current server count.",
  },
  {
    topic: "Distributions",
    mapping:
      "exponential(mean) = Exponential(rate = 1/mean); constant = Deterministic; uniform = Uniform; triangular = Triangular; empirical(values, weights) = Pmf; lognormal(mean, sd) = Lognormal(mean = mu, sd = sigma) with sigma² = ln(1 + sd²/mean²), mu = ln(mean) − sigma²/2 (Ciw takes the underlying normal's parameters); erlang(k, mean) = Erlang(rate = k/mean, num_phases = k).",
  },
  {
    topic: "Time base",
    mapping:
      "All times are minutes. Torvel rounds each sample to a 1 ms tick (half-even), negligible at minute scale. Both process events with t < horizon and measure over [warm-up, horizon).",
  },
  {
    topic: "KPIs",
    mapping:
      "Throughput = exits in the window per hour. Time in system = exit minus system arrival, for customers exiting in the window. Number in system, queue length and utilization are time averages over the window; utilization = busy server-time / (c x window). Ciw values are rebuilt from service and incomplete records; Torvel values are system.throughputPerHour, entity-type cycle times, system.wip, Queue occupancy and Processor calendar utilization.",
  },
];
