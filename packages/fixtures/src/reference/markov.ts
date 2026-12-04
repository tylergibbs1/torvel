import type { ProjectInput } from "@torvel/contracts";
import { chain, constant, exponential, finite, PART, project, seconds, unbounded } from "../dsl.ts";
import { AGREED_TOLERANCE } from "../oracle/equivalence.ts";
import { machineRepair, mmck, saturatedLine } from "../oracle/models.ts";
import type { AnalyticCheck, ReferenceFixture } from "../types.ts";
import { ctmc } from "./checks.ts";

/**
 * Markovian fixtures whose every true value comes from the CTMC oracle, so
 * no expected number is derived by hand. Parameters are swept to cover
 * several buffer sizes, rate ratios and loads.
 */

const { rate, level, share } = AGREED_TOLERANCE;

const runSettings = (baseSeed: number, replications = 30) =>
  ({
    horizon: seconds(20_000),
    warmup: seconds(2_000),
    replications,
    seedPolicy: { kind: "sequential", baseSeed },
  }) as const;

function analytic(
  id: string,
  title: string,
  p: ProjectInput,
  checks: readonly [AnalyticCheck, ...AnalyticCheck[]],
): ReferenceFixture {
  return { id, title, kind: "analytic", project: p, expected: { checks } };
}

// ---------------------------------------------------------------- saturated lines

/** A supply that never starves the first station: a one-place feed a 1 ms pausing source refills. */
const SUPPLY = [
  {
    kind: "source",
    id: "src",
    name: "Supply",
    entityType: "part",
    interarrival: constant(1, "ms"),
    whenBlocked: "pauseArrivals",
  },
  { kind: "queue", id: "feed", name: "Feed", capacity: finite(1) },
] as const;

/**
 * Serial line of exponential stations `s0, s1, …` at `rates` (per second)
 * with buffers `b0, b1, …` between them; a zero buffer is a direct link.
 */
function saturatedLineFixture(
  rates: readonly number[],
  buffers: readonly number[],
  baseSeed: number,
): ReferenceFixture {
  const exact = saturatedLine({ rates, buffers });
  const id = `line-${rates.join("-")}-buffers-${buffers.join("-")}`;
  const path = rates.flatMap((_, i) => {
    const k = buffers[i] ?? 0;
    return k > 0 ? [`s${i}`, `b${i}`] : [`s${i}`];
  });
  const checks: [AnalyticCheck, ...AnalyticCheck[]] = [
    ctmc({ kind: "throughputPerHour" }, exact.throughput * 3600, rate),
  ];
  exact.stations.forEach((st, i) => {
    if (i < rates.length - 1) {
      checks.push(
        ctmc({ kind: "stateShare", objectId: `s${i}`, state: "blocked" }, st.blocked, share),
      );
    }
    if (i > 0) {
      checks.push(
        ctmc({ kind: "stateShare", objectId: `s${i}`, state: "starved" }, st.starved, share),
      );
    }
  });
  exact.buffers.forEach((mean, i) => {
    if ((buffers[i] ?? 0) > 0)
      checks.push(ctmc({ kind: "meanOccupancy", objectId: `b${i}` }, mean, level));
  });
  return analytic(
    id,
    `Saturated line, rates ${rates.join("/")}, buffers ${buffers.join("/")}, against the CTMC`,
    project(
      id,
      {
        entityTypes: PART,
        objects: [
          ...SUPPLY,
          ...rates.flatMap((r, i) => [
            {
              kind: "processor" as const,
              id: `s${i}`,
              name: `S${i}`,
              processTime: exponential(1 / r),
            },
            ...((buffers[i] ?? 0) > 0
              ? [
                  {
                    kind: "queue" as const,
                    id: `b${i}`,
                    name: `B${i}`,
                    capacity: finite(buffers[i] ?? 0),
                  },
                ]
              : []),
          ]),
          { kind: "sink", id: "exit", name: "Exit" },
        ],
        connections: chain("src", "feed", ...path, "exit"),
      },
      runSettings(baseSeed),
    ),
    checks,
  );
}

/** (K+2)/(K+3) for equal rates; the zero-buffer case is F3 (`tandem-no-buffer`). */
export const lineSweep: readonly ReferenceFixture[] = [
  saturatedLineFixture([1, 1], [1], 20_261_301),
  saturatedLineFixture([1, 1], [2], 20_261_302),
  saturatedLineFixture([1, 1], [5], 20_261_303),
  saturatedLineFixture([1, 1.25], [1], 20_261_304),
  /** No closed form: three stations with unequal rates and two buffers. */
  saturatedLineFixture([1, 1.25, 0.9], [1, 2], 20_261_305),
];

// ---------------------------------------------------------------- M/M/c/K

/**
 * Poisson arrivals at `lambda` from a source that pauses while blocked, a
 * queue of `queue` places, `servers` parallel slots at rate `mu`. The source
 * holds one entity while blocked, so the system is M/M/c/K with
 * K = servers + queue + 1.
 */
function mmckFixture(
  lambda: number,
  mu: number,
  servers: number,
  queue: number,
  baseSeed: number,
): ReferenceFixture {
  const exact = mmck({
    arrivalRate: lambda,
    serviceRate: mu,
    servers,
    capacity: servers + queue + 1,
  });
  const id = `mmck-${lambda}-${mu}-c${servers}-q${queue}`;
  return analytic(
    id,
    `M/M/${servers}/${servers + queue + 1} behind a pausing source (λ=${lambda}, μ=${mu}) against the CTMC`,
    project(
      id,
      {
        entityTypes: PART,
        objects: [
          {
            kind: "source",
            id: "src",
            name: "Arrivals",
            entityType: "part",
            interarrival: exponential(1 / lambda),
            whenBlocked: "pauseArrivals",
          },
          { kind: "queue", id: "queue", name: "Queue", capacity: finite(queue) },
          {
            kind: "processor",
            id: "service",
            name: "Service",
            capacity: servers,
            processTime: exponential(1 / mu),
          },
          { kind: "sink", id: "exit", name: "Exit" },
        ],
        connections: chain("src", "queue", "service", "exit"),
      },
      runSettings(baseSeed),
    ),
    [
      ctmc({ kind: "throughputPerHour" }, exact.throughput * 3600, rate),
      ctmc({ kind: "utilization", objectId: "service" }, exact.utilization, rate),
      ctmc({ kind: "wip" }, exact.wip, level),
      ctmc({ kind: "cycleTimeSeconds", entityTypeId: "part" }, exact.timeInSystem, level),
    ],
  );
}

export const mmckSweep: readonly ReferenceFixture[] = [
  mmckFixture(1.5, 1, 2, 1, 20_261_311),
  /** Overloaded: arrivals exceed capacity, so blocking sets the throughput. */
  mmckFixture(3, 1, 2, 3, 20_261_312),
];

// ---------------------------------------------------------------- machine repair

const REPAIR = { machines: 5, meanRun: 10, meanRepair: 2 } as const;
const REPAIR_EXACT = machineRepair({
  machines: REPAIR.machines,
  failureRate: 1 / REPAIR.meanRun,
  repairers: 1,
  repairRate: 1 / REPAIR.meanRepair,
});

/**
 * Finite-source repair (M/M/1//5): five machines circulate forever between
 * running (an unbounded delay, exponential mean 10 s), a repair queue and one
 * repairer (exponential mean 2 s). The source releases the five at the start.
 */
export const machineRepairLoop: ReferenceFixture = analytic(
  "machine-repair",
  "Machine repair M/M/1//5 against the CTMC",
  project(
    "machine repair",
    {
      entityTypes: PART,
      objects: [
        {
          kind: "source",
          id: "src",
          name: "Machines",
          entityType: "part",
          interarrival: constant(1, "ms"),
          maxArrivals: REPAIR.machines,
        },
        {
          kind: "delay",
          id: "run",
          name: "Running",
          duration: exponential(REPAIR.meanRun),
          capacity: unbounded,
        },
        { kind: "queue", id: "waiting", name: "Waiting for repair", capacity: unbounded },
        {
          kind: "processor",
          id: "repair",
          name: "Repair",
          processTime: exponential(REPAIR.meanRepair),
        },
      ],
      connections: [
        ...chain("src", "run", "waiting", "repair"),
        { id: "c_repair_run", from: "repair", to: "run" },
      ],
    },
    runSettings(20_261_321),
  ),
  [
    ctmc({ kind: "utilization", objectId: "repair" }, REPAIR_EXACT.repairerUtilization, rate),
    ctmc({ kind: "meanOccupancy", objectId: "run" }, REPAIR_EXACT.meanUp, level),
    ctmc({ kind: "meanOccupancy", objectId: "waiting" }, REPAIR_EXACT.waitingForRepair, level),
  ],
);
