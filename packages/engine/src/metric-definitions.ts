import type { MetricDefinition } from "@torvel/contracts";

/** How every reported metric is calculated. Recorded in each run manifest. */
export const METRIC_DEFINITIONS: readonly MetricDefinition[] = [
  {
    id: "window",
    label: "Observation window",
    kind: "duration",
    unit: "s",
    definition:
      "Statistics cover [warmup, end). Events at t >= horizon are not processed; all counters and time integrals reset at the warm-up time.",
  },
  {
    id: "system.arrivals",
    label: "Arrivals",
    kind: "count",
    unit: "entities",
    definition: "Entities created by sources during the window.",
  },
  {
    id: "system.completions",
    label: "Completions",
    kind: "count",
    unit: "entities",
    definition: "Entities that entered a sink with disposition 'completed' during the window.",
  },
  {
    id: "system.scrapped",
    label: "Scrapped",
    kind: "count",
    unit: "entities",
    definition: "Entities that entered a sink with disposition 'scrapped' during the window.",
  },
  {
    id: "system.dropped",
    label: "Dropped",
    kind: "count",
    unit: "entities",
    definition:
      "Entities offered to a full queue with whenFull 'drop' during the window; the queue removes them from the system. Per queue in objects.dropped.",
  },
  {
    id: "system.throughputPerHour",
    label: "Throughput",
    kind: "rate",
    unit: "entities/h",
    definition: "completions / window length, scaled to one hour. Null for an empty window.",
  },
  {
    id: "system.wip",
    label: "Work in process",
    kind: "timeWeighted",
    unit: "entities",
    definition:
      "Time-weighted number of entities in the system (created and not yet removed by a sink, batch or split) over the window.",
  },
  {
    id: "system.queueWait",
    label: "Queue waiting time",
    kind: "perEntity",
    unit: "s",
    definition: "Time from entering to leaving a queue, over every queue exit in the window.",
  },
  {
    id: "entityTypes.cycleTime",
    label: "Cycle time",
    kind: "perEntity",
    unit: "s",
    definition:
      "For entities completed in the window: completion time minus creation time. Batches take their oldest member's creation time; split pieces their parent's. Entities still in the system are reported separately as unfinished, with their mean age.",
  },
  {
    id: "conservation",
    label: "Entity conservation",
    kind: "count",
    unit: "entities",
    definition:
      "inSystemAtStart + arrivals + created = completions + scrapped + dropped + consumed + inSystemAtEnd, where created/consumed count batch and split outputs/inputs, dropped counts entities full queues dropped and inSystemAtEnd is counted from object contents.",
  },
  {
    id: "objects.occupancy",
    label: "Occupancy / queue length",
    kind: "timeWeighted",
    unit: "entities",
    definition:
      "Time-weighted number of entities inside the object (units in use for resource pools).",
  },
  {
    id: "objects.timeInObject",
    label: "Time in object",
    kind: "perEntity",
    unit: "s",
    definition:
      "Time from entering to leaving, for entities that left during the window. For queues this is the waiting time.",
  },
  {
    id: "objects.states",
    label: "Station states",
    kind: "duration",
    unit: "s",
    definition:
      "Processor time by state, in priority order: down (failed) > busy (any slot processing) > blocked (a finished entity cannot leave) > offShift > waitingResource (an entity was refused for lack of resources) > starved (nothing to do).",
  },
  {
    id: "objects.utilization.calendar",
    label: "Utilization (calendar)",
    kind: "ratio",
    unit: "fraction",
    definition: "Busy unit-time / (capacity x window length). Blocked time is not busy.",
  },
  {
    id: "objects.utilization.scheduledAvailable",
    label: "Utilization (scheduled available)",
    kind: "ratio",
    unit: "fraction",
    definition:
      "Busy unit-time / (capacity x available time). Available = not down and either on shift or finishing work started before the shift ended (pools: on shift). Null if never available.",
  },
];
